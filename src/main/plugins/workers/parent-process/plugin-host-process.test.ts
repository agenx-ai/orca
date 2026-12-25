import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import {
  pluginEvent,
  pluginRequest,
  pluginResult,
  type PluginEnvelope
} from '../../../../shared/plugins/frames/plugin-protocol'
import {
  pluginWorkerFatal,
  WORKER_EVENTS
} from '../../../../shared/plugins/workers/plugin-host-protocol'
import { PluginWorkspaceFileWatches } from '../../events/plugin-workspace-file-watches'
import type { PluginRuntimeFileWatch } from '../../runtime/plugin-runtime-file-watch'
import type { WorkspaceFileRoute } from '../host-api/plugin-workspace-file-route'
import { startPluginWorker } from './plugin-host-process'

class FakeWorkerProcess extends EventEmitter {
  connected = true
  stdout = new PassThrough()
  stderr = new PassThrough()
  sent: PluginEnvelope[] = []
  kill = vi.fn(() => true)
  send(message: PluginEnvelope): boolean {
    this.sent.push(message)
    return true
  }
}

const fakeWorker = vi.hoisted(() => {
  const ref: { current: FakeWorkerProcess | null } = { current: null }
  return ref
})

vi.mock('node:child_process', () => ({
  fork: () => {
    fakeWorker.current = new FakeWorkerProcess()
    return fakeWorker.current
  }
}))

async function startReadyWorker() {
  const lines: string[] = []
  const started = startPluginWorker({
    pluginId: 'test.plugin',
    rootDir: '/plugins/test.plugin',
    mainEntry: 'worker.js',
    entryPath: '/app/plugin-host-entry.js',
    grantedCapabilities: [],
    executeHostCall: async () => ({ ok: true, value: null }),
    log: (_level, line) => lines.push(line)
  })
  const child = fakeWorker.current
  if (!child) {
    throw new Error('startPluginWorker did not fork')
  }
  child.emit('message', pluginEvent(WORKER_EVENTS.ready, { commands: [] }))
  const handle = await started
  const deliveries = () =>
    child.sent.flatMap((message) => (message.kind === 'req' ? [message] : []))
  return { handle, child, lines, deliveries }
}

function deliveryParams(value: unknown): { event: string; payload: unknown } | null {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('event' in value) ||
    typeof value.event !== 'string'
  ) {
    return null
  }
  return { event: value.event, payload: 'payload' in value ? value.payload : undefined }
}

describe('startPluginWorker event delivery', () => {
  it('holds a burst past the in-flight window and sends it in order as acks arrive', async () => {
    const { handle, child, deliveries } = await startReadyWorker()
    // IPC acks arrive on a later turn, so a synchronous burst is fully sent before any can land.
    for (let index = 0; index < 300; index++) {
      handle.deliverEvent('agent.status.changed', index)
    }
    for (let acked = 0; acked < deliveries().length; acked++) {
      child.emit('message', pluginResult(deliveries()[acked].id, null))
    }

    expect(child.kill).not.toHaveBeenCalled()
    expect(deliveries().map((request) => request.params)).toEqual(
      Array.from({ length: 300 }, (_, index) => ({ event: 'agent.status.changed', payload: index }))
    )
    expect(handle.inFlightCount()).toBe(0)
  })

  it('drops queued events once dispose starts, so none runs after shutdown', async () => {
    const { handle, child, deliveries } = await startReadyWorker()
    // Fill the in-flight window and leave the rest queued.
    for (let index = 0; index < 100; index++) {
      handle.deliverEvent('agent.status.changed', index)
    }
    const sentBeforeDispose = child.sent.length
    const disposing = handle.dispose()

    // An in-flight ack after shutdown began must not promote a queued event.
    child.emit('message', pluginResult(deliveries()[0].id, null))
    child.emit('exit', 0)
    await disposing

    const after = child.sent.slice(sentBeforeDispose)
    expect(after.some((message) => message.kind === 'req')).toBe(false)
    expect(
      after.some((message) => message.kind === 'evt' && message.event === WORKER_EVENTS.shutdown)
    ).toBe(true)
  })

  it('kills a worker whose unacknowledged backlog passes the queue bound', async () => {
    const { handle, child, lines } = await startReadyWorker()
    for (let index = 0; index < 2_000; index++) {
      handle.deliverEvent('agent.status.changed', index)
    }

    expect(child.kill).toHaveBeenCalledWith('SIGKILL')
    expect(lines).toContain('[plugin:test.plugin] exceeded the pending event limit')
  })
})

describe('startPluginWorker fatal errors', () => {
  it('logs the error a ready worker reports before it dies', async () => {
    const { child, lines } = await startReadyWorker()
    child.emit('message', pluginWorkerFatal('Error: crashprobe boom\n    at worker.js:1:1'))

    expect(child.kill).toHaveBeenCalledWith('SIGKILL')
    expect(lines).toContain(
      '[plugin:test.plugin] worker crashed: Error: crashprobe boom\n    at worker.js:1:1'
    )
  })
})

describe('startPluginWorker file watch events', () => {
  it('merges same-path changes before an ACK and delivers the queued update after it', async () => {
    vi.useFakeTimers()
    const { handle, child, deliveries } = await startReadyWorker()
    try {
      const deliverFileWatchEvent = handle.deliverFileWatchEvent
      if (!deliverFileWatchEvent) {
        throw new Error('worker handle must deliver file watch events')
      }
      const frames: { emit: (event: unknown) => void }[] = []
      const registry = new PluginWorkspaceFileWatches((_pluginId, payload, delivery) => {
        deliverFileWatchEvent(payload, delivery)
      })
      const watchRoute: WorkspaceFileRoute = {
        kind: 'runtime',
        environmentId: 'env',
        selector: 'id:board'
      }
      const run: PluginRuntimeFileWatch = (_route, emit, signal) => {
        frames.push({ emit })
        emit({ type: 'root', rootPath: '/srv/board' })
        emit({ type: 'ready' })
        return new Promise((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true })
        )
      }
      const watchId = await registry.start({
        pluginId: 'test.plugin',
        workspaceId: 'board',
        prefix: '.orca-board',
        route: watchRoute,
        run
      })
      try {
        frames[0].emit({
          type: 'changed',
          events: [
            { kind: 'create', absolutePath: '/srv/board/.orca-board/a.md' },
            { kind: 'update', absolutePath: '/srv/board/.orca-board/a.md' }
          ]
        })
        await vi.advanceTimersByTimeAsync(150)
        expect(deliveries()).toHaveLength(1)
        expect(deliveries()[0].params).toEqual({
          event: 'workspace.files.changed',
          payload: {
            workspaceId: 'board',
            relativePath: '.orca-board/a.md',
            kind: 'create'
          }
        })

        frames[0].emit({
          type: 'changed',
          events: [{ kind: 'update', absolutePath: '/srv/board/.orca-board/a.md' }]
        })
        await vi.advanceTimersByTimeAsync(150)
        expect(deliveries()).toHaveLength(1)

        child.emit('message', pluginResult(deliveries()[0].id, null))
        expect(deliveries()).toHaveLength(2)
        expect(deliveries()[1].params).toEqual({
          event: 'workspace.files.changed',
          payload: {
            workspaceId: 'board',
            relativePath: '.orca-board/a.md',
            kind: 'update'
          }
        })
        child.emit('message', pluginResult(deliveries()[1].id, null))
        expect(handle.inFlightCount()).toBe(0)
      } finally {
        registry.stop('test.plugin', watchId)
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps file events queued behind ordinary events in the shared window without losing either', async () => {
    const { handle, child, deliveries } = await startReadyWorker()
    for (let index = 0; index < 70; index++) {
      handle.deliverEvent('agent.status.changed', index)
    }
    handle.deliverFileWatchEvent?.(
      { workspaceId: 'board', relativePath: '.orca-board/a.md', kind: 'update' },
      { watchId: 'watch-1', prefix: '.orca-board', isCurrent: () => true }
    )
    expect(deliveries()).toHaveLength(64)

    let acked = 0
    while (acked < 71) {
      const next = deliveries()[acked]
      if (!next) {
        throw new Error('missing delivery to acknowledge')
      }
      child.emit('message', pluginResult(next.id, null))
      acked += 1
    }
    expect(handle.inFlightCount()).toBe(0)
    expect(child.kill).not.toHaveBeenCalled()
    const params = deliveries().map((delivery) => deliveryParams(delivery.params))
    expect(params.filter((entry) => entry?.event === 'workspace.files.changed')).toEqual([
      {
        event: 'workspace.files.changed',
        payload: { workspaceId: 'board', relativePath: '.orca-board/a.md', kind: 'update' }
      }
    ])
    expect(
      params
        .filter((entry) => entry?.event === 'agent.status.changed')
        .map((entry) => entry?.payload)
    ).toEqual(Array.from({ length: 70 }, (_, index) => index))
  })

  it('cancels a ready workspace file watch when the worker process exits', async () => {
    let runSignal: AbortSignal | undefined
    let runEmit: ((event: unknown) => void) | undefined
    const events: unknown[] = []
    const registry = new PluginWorkspaceFileWatches((pluginId, event) => {
      events.push({ pluginId, ...event })
    })
    const run: PluginRuntimeFileWatch = (_route, emit, signal) => {
      runSignal = signal
      runEmit = emit
      emit({ type: 'root', rootPath: '/srv/board' })
      emit({ type: 'ready' })
      return new Promise((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true })
      )
    }
    const lines: string[] = []
    const watchRoute: WorkspaceFileRoute = {
      kind: 'runtime',
      environmentId: 'env',
      selector: 'id:board'
    }
    const started = startPluginWorker({
      pluginId: 'test.plugin',
      rootDir: '/plugins/test.plugin',
      mainEntry: 'worker.js',
      entryPath: '/app/plugin-host-entry.js',
      grantedCapabilities: [],
      executeHostCall: async (method, params, _signal, workerLifetime) => {
        if (method !== 'workspaceFiles.watchStart') {
          return { ok: true, value: null }
        }
        const watchId = await registry.start({
          pluginId: 'test.plugin',
          workspaceId: 'board',
          prefix: '.orca-board',
          route: watchRoute,
          run,
          workerLifetime
        })
        void params
        return { ok: true, value: { watchId } }
      },
      log: (_level, line) => lines.push(line)
    })
    const child = fakeWorker.current
    if (!child) {
      throw new Error('startPluginWorker did not fork')
    }
    child.emit('message', pluginEvent(WORKER_EVENTS.ready, { commands: [] }))
    const handle = await started
    child.emit('message', pluginRequest(1, 'workspaceFiles.watchStart', { workspaceId: 'board' }))
    await vi.waitFor(() =>
      expect(child.sent.some((message) => message.kind === 'res' && message.id === 1)).toBe(true)
    )
    expect(registry.hasPluginWatches('test.plugin')).toBe(true)
    expect(runSignal?.aborted).toBe(false)

    child.emit('exit', 1)
    await vi.waitFor(() => expect(runSignal?.aborted).toBe(true))
    expect(registry.hasPluginWatches('test.plugin')).toBe(false)
    runEmit?.({
      type: 'changed',
      events: [{ kind: 'update', absolutePath: '/srv/board/.orca-board/late.md' }]
    })
    expect(events).toEqual([])
    expect(lines).toEqual([])
    await handle.dispose()
  })
})
