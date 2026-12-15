import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { PluginWorkspaceFilesChanged } from '../../../shared/plugins/events/plugin-events'
import {
  pluginRuntimeFileWatch,
  WATCH_UPDATE_REQUIRED,
  type PluginRuntimeFileWatch
} from '../runtime/plugin-runtime-file-watch'
import type { FileWatchStreamRuntime } from '../../runtime/rpc/methods/files/file-watch-stream-lifecycle'
import { getWatchedPairedWorkspace } from '../workers/host-api/plugin-workspace-file-paired-route'
import { PluginWorkerEventDelivery } from '../workers/parent-process/plugin-file-event-mailbox'
import type { WorkspaceFileRoute } from '../workers/host-api/plugin-workspace-file-route'
import { PluginWorkspaceFileWatches } from './plugin-workspace-file-watches'
import { advanceRuntimeEnvironmentTransportGeneration } from '../../ipc/runtime-environments/connections/runtime-environment-transport-generation'
import {
  clearRuntimeEnvironmentManualDisconnect,
  isRuntimeEnvironmentManuallyDisconnected,
  markRuntimeEnvironmentManuallyDisconnected
} from '../../ipc/runtime-environments/connectivity/runtime-environment-manual-disconnect'

const route: WorkspaceFileRoute = {
  kind: 'runtime',
  environmentId: 'env',
  selector: 'id:board',
  runtimeId: 'runtime-1'
}

function harness(rootPath: string) {
  const frames: { emit: (event: unknown) => void; signal: AbortSignal }[] = []
  const events: (PluginWorkspaceFilesChanged & { pluginId: string })[] = []
  const registry = new PluginWorkspaceFileWatches((pluginId, event) => {
    events.push({ pluginId, ...event })
  })
  const run: PluginRuntimeFileWatch = (_route, emit, signal) => {
    frames.push({ emit, signal })
    emit({ type: 'root', rootPath })
    emit({ type: 'ready' })
    return new Promise((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true })
    )
  }
  const lifetimes = new Map<string, AbortController>()
  const start = (pluginId: string, prefix: string) => {
    const lifetime = lifetimes.get(pluginId) ?? new AbortController()
    lifetimes.set(pluginId, lifetime)
    return registry.start({
      pluginId,
      workspaceId: 'board',
      prefix,
      route,
      run,
      workerLifetime: lifetime.signal
    })
  }
  return { registry, start, frames, events, stopWorker: (id: string) => lifetimes.get(id)?.abort() }
}

afterEach(() => vi.useRealTimers())

it('shares one stream, filters by segment and isolates leases across replacement and stop', async () => {
  vi.useFakeTimers()
  const { registry, start, frames, events, stopWorker } = harness('D:\\watch\\canonical')
  const first = await start('plugin-a', '.orca-board')
  const other = await start('plugin-b', '.orca-board-v2')
  expect(frames).toHaveLength(1)
  const frame = frames[0]
  frame.emit({
    type: 'changed',
    events: [
      { kind: 'create', absolutePath: 'd:\\watch\\canonical\\.orca-board\\a.md' },
      { kind: 'update', absolutePath: 'D:\\watch\\canonical-sibling\\.orca-board\\hidden.md' },
      { kind: 'update', absolutePath: 'D:\\watch\\canonical\\.orca-board-v2\\b.md' }
    ]
  })
  await vi.advanceTimersByTimeAsync(100)
  frame.emit({
    type: 'changed',
    events: [{ kind: 'update', absolutePath: 'd:\\watch\\canonical\\.orca-board\\a.md' }]
  })
  await vi.advanceTimersByTimeAsync(50)
  expect(events).toEqual([])
  await vi.advanceTimersByTimeAsync(100)
  expect(events).toEqual([
    {
      pluginId: 'plugin-a',
      workspaceId: 'board',
      relativePath: '.orca-board/a.md',
      kind: 'create'
    },
    {
      pluginId: 'plugin-b',
      workspaceId: 'board',
      relativePath: '.orca-board-v2/b.md',
      kind: 'update'
    }
  ])
  frame.emit({
    type: 'changed',
    events: [
      {
        kind: 'rename',
        oldAbsolutePath: 'D:\\watch\\canonical\\.orca-board\\a.md',
        absolutePath: 'D:\\watch\\canonical\\.orca-board-v2\\a.md'
      }
    ]
  })
  await vi.advanceTimersByTimeAsync(150)
  expect(events.slice(2)).toEqual([
    {
      pluginId: 'plugin-a',
      workspaceId: 'board',
      relativePath: '.orca-board/a.md',
      kind: 'delete'
    },
    {
      pluginId: 'plugin-b',
      workspaceId: 'board',
      relativePath: '.orca-board-v2/a.md',
      kind: 'create'
    }
  ])
  const replacement = await start('plugin-a', 'next')
  registry.stop('plugin-a', first)
  registry.stop('plugin-a', other)
  registry.stop('plugin-a', replacement)
  expect(frame.signal.aborted).toBe(false)
  stopWorker('plugin-b')
  expect(frame.signal.aborted).toBe(true)
})

it('clears stale paths on overflow, retries a disconnected lease and emits a resync', async () => {
  vi.useFakeTimers()
  const { registry, start, frames, events } = harness('/srv/board')
  const id = await start('plugin', '.orca-board')
  const frame = frames[0]
  frame.emit({
    type: 'changed',
    events: [{ kind: 'update', absolutePath: '/srv/board/.orca-board/a.md' }]
  })
  frame.emit({ type: 'changed', events: [{ kind: 'overflow', absolutePath: '/srv/board' }] })
  frame.emit({ type: 'end' })
  frame.emit({
    type: 'changed',
    events: [{ kind: 'update', absolutePath: '/srv/board/.orca-board/late.md' }]
  })
  await vi.advanceTimersByTimeAsync(1_000)
  expect(frames).toHaveLength(2)
  expect(events).toEqual(
    ['overflow', 'disconnected', 'resync'].map((kind) => ({
      pluginId: 'plugin',
      workspaceId: 'board',
      relativePath: '.orca-board',
      kind
    }))
  )
  registry.stop('plugin', id)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(frames).toHaveLength(2)
  expect(frames[1].signal.aborted).toBe(true)
})

it('suppresses a verified own write only for the writer and does not swallow an external edit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'plugin-file-watch-'))
  try {
    const path = join(root, 'board.md')
    const { registry, start, frames, events, stopWorker } = harness(root)
    await start('writer', 'board.md')
    await start('other', 'board.md')
    const change = () =>
      frames[0].emit({ type: 'changed', events: [{ kind: 'update', absolutePath: path }] })
    const checked = Promise.withResolvers<void>()
    const verify = async () => {
      const own = (await readFile(path, 'utf8')) === 'host write'
      checked.resolve()
      return own
    }
    await writeFile(path, 'host write')
    registry.trackWrite('writer', route, 'board.md', Promise.resolve(true), verify)
    change()
    await vi.waitFor(() => expect(events.map(({ pluginId }) => pluginId)).toEqual(['other']))
    await checked.promise

    registry.trackWrite('writer', route, 'board.md', Promise.resolve(true), verify)
    await writeFile(path, 'external write')
    change()
    await vi.waitFor(() =>
      expect(events.map(({ pluginId }) => pluginId)).toEqual(['other', 'other', 'writer'])
    )
    stopWorker('writer')
    stopWorker('other')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('cancels a pending stream when its worker stops and ignores late frames', async () => {
  const worker = new AbortController()
  const opened = Promise.withResolvers<{ emit: (event: unknown) => void; signal: AbortSignal }>()
  const registry = new PluginWorkspaceFileWatches(() => {
    throw new Error('a stopped worker must not receive late events')
  })
  const starting = registry.start({
    pluginId: 'plugin',
    workspaceId: 'board',
    prefix: '.orca-board',
    route,
    workerLifetime: worker.signal,
    run: (_route, emit, signal) => {
      opened.resolve({ emit, signal })
      return new Promise((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true })
      )
    }
  })
  const frame = await opened.promise
  worker.abort()
  frame.emit({ type: 'root', rootPath: '/srv/board' })
  frame.emit({ type: 'ready' })
  await expect(starting).rejects.toThrow()
  expect(frame.signal.aborted).toBe(true)
  expect(registry.hasPluginWatches('plugin')).toBe(false)
})

function unexpectedLocalFileWatch(): never {
  throw new Error('A paired file watch must not use the local runtime')
}

const unusedLocalRuntime: FileWatchStreamRuntime = {
  watchFileExplorer: unexpectedLocalFileWatch,
  registerSubscriptionCleanup: unexpectedLocalFileWatch,
  retrySubscriptionCleanupAfter: unexpectedLocalFileWatch,
  cleanupSubscription: unexpectedLocalFileWatch,
  cleanupSubscriptionAndWait: unexpectedLocalFileWatch
}

const subscribe = vi.hoisted(() => vi.fn())
vi.mock('../runtime/plugin-paired-file-watch-workspace', () => ({
  observePairedFileWatchWorkspace: () => () => undefined
}))
vi.mock('../../ipc/runtime-environments/requests/runtime-environment-subscription-routing', () => ({
  subscribeRuntimeEnvironment: subscribe
}))

it('accepts an older paired server using the original files.watch frames and rebinds the same durable workspace', async () => {
  vi.useFakeTimers()
  let runtimeId = 'runtime-1'
  const selector = () => (runtimeId === 'runtime-1' ? 'board' : 'board-moved')
  let end = () => {}
  let change = () => {}
  const opened: unknown[] = []
  subscribe.mockImplementation(
    async (_userData, _environment, _method, params, _timeout, callbacks) => {
      opened.push(params)
      end = callbacks.onClose
      change = () =>
        callbacks.onEvent({
          type: 'response',
          response: {
            id: 'watch',
            ok: true,
            result: {
              type: 'changed',
              events: [{ kind: 'update', absolutePath: '/canonical/board/.orca-board/a.md' }]
            },
            _meta: { runtimeId }
          }
        })
      callbacks.onEvent({
        type: 'response',
        response: { id: 'watch', ok: true, result: { type: 'ready' }, _meta: { runtimeId } }
      })
      return { close: () => {} }
    }
  )
  const run = pluginRuntimeFileWatch(unusedLocalRuntime, '/unused', async (_env, method) => ({
    id: method,
    ok: true,
    _meta: { runtimeId },
    result:
      method === 'worktree.show'
        ? { worktree: { id: selector(), path: '/srv/board', instanceId: 'durable' } }
        : method === 'worktree.ps'
          ? {
              worktrees: [
                { worktreeId: 'board', worktreeInstanceId: 'different' },
                { worktreeId: selector(), worktreeInstanceId: 'durable' }
              ]
            }
          : {}
  }))
  const perKind: string[] = []
  const registry = new PluginWorkspaceFileWatches((_plugin, event) => perKind.push(event.kind))
  const watchId = await registry.start({
    pluginId: 'plugin',
    workspaceId: 'paired-board',
    prefix: '.orca-board',
    route,
    run
  })
  change()
  expect(perKind).toEqual(['overflow'])
  runtimeId = 'runtime-2'
  end()
  await vi.advanceTimersByTimeAsync(0)
  expect(() => getWatchedPairedWorkspace('paired-board')).toThrow()
  await vi.advanceTimersByTimeAsync(1_000)
  await vi.waitFor(() => expect(perKind).toEqual(['overflow', 'disconnected', 'resync']))
  expect(opened).toEqual([
    { worktree: 'id:board', batchCadence: 'interval' },
    { worktree: 'id:board-moved', batchCadence: 'interval' }
  ])
  expect(getWatchedPairedWorkspace('paired-board')).toMatchObject({
    selector: 'id:board-moved',
    runtimeId: 'runtime-2'
  })
  registry.stop('plugin', watchId)
  expect(getWatchedPairedWorkspace('paired-board')).toBeUndefined()
})

it('reopens a folder stream after a silent shared-control retirement and explicit reconnect', async () => {
  vi.useFakeTimers()
  const environmentId = 'manual-reconnect-env'
  const workspaceId = 'manual-reconnect-folder'
  const target: WorkspaceFileRoute = {
    kind: 'runtime',
    environmentId,
    selector: 'id:folder-workspace:board',
    instanceId: 'folder-instance',
    runtimeId: 'same-runtime'
  }
  const retired = vi.fn()
  const events: string[] = []
  const registry = new PluginWorkspaceFileWatches((_plugin, event) => events.push(event.kind))
  const methods: string[] = []
  const run = pluginRuntimeFileWatch(unusedLocalRuntime, '/unused', async (_env, method) => {
    methods.push(method)
    if (isRuntimeEnvironmentManuallyDisconnected(environmentId)) {
      return {
        id: method,
        ok: false,
        error: { code: 'runtime_manually_disconnected', message: 'disconnected' }
      }
    }
    if (method !== 'status.get' && method !== 'worktree.show') {
      throw new Error('Same-runtime reconnect should not need a catalog scan')
    }
    return {
      id: method,
      ok: true,
      _meta: { runtimeId: 'same-runtime' },
      result:
        method === 'worktree.show'
          ? {
              worktree: {
                id: 'folder-workspace:board',
                path: '/srv/board',
                instanceId: 'folder-instance'
              }
            }
          : {}
    }
  })
  let deliverChange = () => {}
  subscribe.mockImplementation(
    async (_userData, _environment, _method, _params, _timeout, callbacks) => {
      const emit = (result: unknown) =>
        callbacks.onEvent({
          type: 'response',
          response: { id: 'watch', ok: true, result, _meta: { runtimeId: 'same-runtime' } }
        })
      emit({ type: 'ready' })
      deliverChange = () =>
        emit({
          type: 'changed',
          events: [{ kind: 'update', absolutePath: '/srv/board/.orca-board/a.md' }]
        })
      // Intentional shared-control close does not call onClose or onError.
      return { close: retired }
    }
  )
  let watchId: string | undefined
  try {
    watchId = await registry.start({
      pluginId: 'plugin',
      workspaceId,
      prefix: '.orca-board',
      route: target,
      run
    })
    markRuntimeEnvironmentManuallyDisconnected(environmentId)
    advanceRuntimeEnvironmentTransportGeneration(environmentId)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(retired).toHaveBeenCalledTimes(1)
    expect(events).toEqual(['disconnected'])
    clearRuntimeEnvironmentManualDisconnect(environmentId)
    advanceRuntimeEnvironmentTransportGeneration(environmentId)
    await vi.advanceTimersByTimeAsync(2_000)
    await vi.waitFor(() => expect(events).toEqual(['disconnected', 'resync']))
    deliverChange()
    await vi.advanceTimersByTimeAsync(150)
    expect(events).toEqual(['disconnected', 'resync', 'update'])
    expect(methods).not.toContain('worktree.ps')
  } finally {
    clearRuntimeEnvironmentManualDisconnect(environmentId)
    if (watchId) {
      registry.stop('plugin', watchId)
    }
  }
})

it('shows an upgrade hint only if the paired server refuses files.watch', async () => {
  subscribe.mockImplementationOnce(
    async (_userData, _environment, _method, _params, _timeout, callbacks) => {
      callbacks.onEvent({
        type: 'response',
        response: {
          id: 'watch',
          ok: false,
          error: { code: 'method_not_found', message: 'Unknown method' }
        }
      })
      return { close: () => {} }
    }
  )
  const run = pluginRuntimeFileWatch(unusedLocalRuntime, '/unused', async (_env, method) => ({
    id: method,
    ok: true,
    _meta: { runtimeId: 'runtime-1' },
    result: method === 'worktree.show' ? { worktree: { id: 'board', path: '/srv/board' } } : {}
  }))
  const registry = new PluginWorkspaceFileWatches(() => {
    throw new Error('a rejected watch must not deliver events')
  })
  await expect(
    registry.start({
      pluginId: 'plugin',
      workspaceId: 'older-board',
      prefix: '.orca-board',
      route,
      run
    })
  ).rejects.toMatchObject({
    code: 'unavailable',
    message: WATCH_UPDATE_REQUIRED
  })
  expect(registry.hasPluginWatches('plugin')).toBe(false)
})

it('an earlier echo check cannot settle a later event, and stopping cancels an in-flight check', async () => {
  vi.useFakeTimers()
  const { registry, start, frames, events } = harness('/srv/board')
  const first = await start('writer', 'board.md')
  const other = await start('other', 'board.md')
  const checks: { signal: AbortSignal; finish: (own: boolean) => void }[] = []
  registry.trackWrite(
    'writer',
    route,
    'board.md',
    Promise.resolve(true),
    (signal) => new Promise((finish) => checks.push({ signal, finish }))
  )
  const change = () =>
    frames[0].emit({
      type: 'changed',
      events: [{ kind: 'update', absolutePath: '/srv/board/board.md' }]
    })
  change()
  await vi.advanceTimersByTimeAsync(150)
  change()
  expect(checks[0].signal.aborted).toBe(true)
  await vi.advanceTimersByTimeAsync(150)
  checks[0].finish(true)
  checks[1].finish(false)
  await vi.advanceTimersByTimeAsync(0)
  expect(events.filter(({ pluginId }) => pluginId === 'writer')).toHaveLength(1)
  registry.trackWrite(
    'writer',
    route,
    'board.md',
    Promise.resolve(true),
    (signal) => new Promise((finish) => checks.push({ signal, finish }))
  )
  change()
  await vi.advanceTimersByTimeAsync(150)
  registry.stop('writer', first)
  expect(checks[2].signal.aborted).toBe(true)
  expect(frames[0].signal.aborted).toBe(false)
  registry.stop('other', other)
})

it('coalesces file bursts behind a worker ACK instead of exceeding the global event limit', () => {
  const sent: { id: number; payload: unknown }[] = []
  let id = 0
  const worker = new PluginWorkerEventDelivery({
    limit: 64,
    timeoutMs: 5_000,
    nextId: () => id++,
    isRunning: () => true,
    send: (id, _event, payload) => sent.push({ id, payload }),
    onBlocked: () => {
      throw new Error('file events exceeded the worker pending limit')
    }
  })
  try {
    const delivery = { watchId: 'active', prefix: '.orca-board', isCurrent: () => true }
    for (let index = 0; index < 100; index++) {
      worker.deliverFile(
        { workspaceId: 'board', relativePath: `.orca-board/${index}.md`, kind: 'update' },
        delivery
      )
    }
    expect(sent).toHaveLength(1)
    worker.acknowledge(sent[0].id)
    expect(sent).toEqual([
      {
        id: 0,
        payload: { workspaceId: 'board', relativePath: '.orca-board/0.md', kind: 'update' }
      },
      { id: 1, payload: { workspaceId: 'board', relativePath: '.orca-board', kind: 'overflow' } }
    ])
  } finally {
    worker.clear()
  }
})
