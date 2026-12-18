import { statSync, watch as watchFs } from 'node:fs'
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { FsChangeEvent } from '../../../shared/file-watch/filesystem-change-event'
import {
  PLUGIN_EVENT_PAYLOAD_SCHEMAS,
  type PluginWorkspaceFilesChanged
} from '../../../shared/plugins/events/plugin-events'
import {
  pluginRuntimeFileWatch,
  type PluginRuntimeFileWatch
} from '../runtime/plugin-runtime-file-watch'
import type { FileWatchStreamRuntime } from '../../runtime/rpc/methods/files/file-watch-stream-lifecycle'
import { createPluginWorkerEventWindow } from '../workers/parent-process/plugin-worker-event-window'
import type { WorkspaceFileRoute } from '../workers/host-api/plugin-workspace-file-route'
import { PluginWorkspaceFileWatches } from './plugin-workspace-file-watches'

const route: WorkspaceFileRoute = {
  kind: 'runtime',
  environmentId: 'env',
  selector: 'id:board',
  runtimeId: 'runtime-1'
}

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

afterEach(() => vi.useRealTimers())

function watchRealDirectory(
  root: string,
  callback: (events: FsChangeEvent[]) => void,
  onTerminalError?: (error: Error) => void,
  signal?: AbortSignal,
  options?: { onRootPath?: (rootPath: string) => void }
): Promise<() => Promise<void>> {
  const known = new Set<string>()
  const watcher = watchFs(root, { recursive: true }, (_eventType, filename) => {
    if (typeof filename !== 'string') {
      return
    }
    const absolutePath = join(root, filename)
    let stats: ReturnType<typeof statSync>
    try {
      stats = statSync(absolutePath)
    } catch {
      if (known.delete(absolutePath)) {
        callback([{ kind: 'delete', absolutePath }])
      }
      return
    }
    if (stats.isDirectory()) {
      return
    }
    const kind = known.has(absolutePath) ? 'update' : 'create'
    known.add(absolutePath)
    callback([{ kind, absolutePath }])
  })
  watcher.on('error', (error) => onTerminalError?.(error))
  let closed = false
  const close = (): void => {
    if (closed) {
      return
    }
    closed = true
    watcher.close()
  }
  options?.onRootPath?.(root)
  signal?.addEventListener('abort', close, { once: true })
  return Promise.resolve(async () => {
    close()
  })
}

function realLocalWatchRuntime(root: string) {
  const cleanups = new Map<string, () => void | Promise<void>>()
  const signals: AbortSignal[] = []
  let opened = 0
  let closed = 0
  const runtime: FileWatchStreamRuntime = {
    watchFileExplorer: async (_worktree, callback, onTerminalError, signal, options) => {
      opened += 1
      if (signal) {
        signals.push(signal)
      }
      const dispose = await watchRealDirectory(root, callback, onTerminalError, signal, {
        onRootPath: options?.onRootPath
      })
      return async () => {
        await dispose()
        closed += 1
      }
    },
    registerSubscriptionCleanup: (id, cleanup) => {
      cleanups.set(id, cleanup)
    },
    retrySubscriptionCleanupAfter: () => undefined,
    cleanupSubscription: (id) => {
      const cleanup = cleanups.get(id)
      if (cleanup) {
        cleanups.delete(id)
        void Promise.resolve(cleanup()).catch(() => undefined)
      }
    },
    cleanupSubscriptionAndWait: async (id) => {
      const cleanup = cleanups.get(id)
      if (cleanup) {
        cleanups.delete(id)
        await cleanup()
      }
    }
  }
  return { runtime, opened: () => opened, closed: () => closed, signals }
}

it('watches real temporary directory changes for local routes and isolates leases on one stream', async () => {
  const root = await mkdtemp(join(tmpdir(), 'plugin-file-watch-real-'))
  try {
    await mkdir(join(root, '.orca-board'))
    await mkdir(join(root, '.orca-board-v2'))
    const events: (PluginWorkspaceFilesChanged & { pluginId: string })[] = []
    const registry = new PluginWorkspaceFileWatches((pluginId, event) => {
      events.push({ pluginId, ...event })
    })
    const local = realLocalWatchRuntime(root)
    const run = pluginRuntimeFileWatch(local.runtime, '/unused', async () => {
      throw new Error('a local watch must not use a paired environment')
    })
    const localRoute: WorkspaceFileRoute = {
      kind: 'local',
      hostId: 'local',
      rootPath: root,
      selector: 'id:workspace-1'
    }
    const first = await registry.start({
      pluginId: 'plugin-a',
      workspaceId: 'board',
      prefix: '.orca-board',
      route: localRoute,
      run
    })
    const second = await registry.start({
      pluginId: 'plugin-b',
      workspaceId: 'board',
      prefix: '.orca-board-v2',
      route: localRoute,
      run
    })
    expect(local.opened()).toBe(1)
    const aEvents = () => events.filter(({ pluginId }) => pluginId === 'plugin-a')
    const bEvents = () => events.filter(({ pluginId }) => pluginId === 'plugin-b')

    await writeFile(join(root, '.orca-board', 'a.md'), 'one')
    await vi.waitFor(
      () =>
        expect(aEvents()).toContainEqual({
          pluginId: 'plugin-a',
          workspaceId: 'board',
          relativePath: '.orca-board/a.md',
          kind: 'create'
        }),
      { timeout: 5_000 }
    )
    await writeFile(join(root, '.orca-board-v2', 'b.md'), 'one')
    await vi.waitFor(
      () =>
        expect(bEvents()).toContainEqual({
          pluginId: 'plugin-b',
          workspaceId: 'board',
          relativePath: '.orca-board-v2/b.md',
          kind: 'create'
        }),
      { timeout: 5_000 }
    )
    expect(aEvents().map(({ relativePath }) => relativePath)).not.toContain('.orca-board-v2/b.md')

    await writeFile(join(root, '.orca-board', 'a.md'), 'two')
    await vi.waitFor(
      () =>
        expect(aEvents()).toContainEqual({
          pluginId: 'plugin-a',
          workspaceId: 'board',
          relativePath: '.orca-board/a.md',
          kind: 'update'
        }),
      { timeout: 5_000 }
    )
    await unlink(join(root, '.orca-board', 'a.md'))
    await vi.waitFor(
      () =>
        expect(aEvents()).toContainEqual({
          pluginId: 'plugin-a',
          workspaceId: 'board',
          relativePath: '.orca-board/a.md',
          kind: 'delete'
        }),
      { timeout: 5_000 }
    )
    expect(local.opened()).toBe(1)

    registry.stop('plugin-a', first)
    const aCount = aEvents().length
    await writeFile(join(root, '.orca-board-v2', 'b.md'), 'two')
    await vi.waitFor(
      () =>
        expect(bEvents()).toContainEqual({
          pluginId: 'plugin-b',
          workspaceId: 'board',
          relativePath: '.orca-board-v2/b.md',
          kind: 'update'
        }),
      { timeout: 5_000 }
    )
    expect(aEvents()).toHaveLength(aCount)

    registry.stop('plugin-b', second)
    await vi.waitFor(() => expect(local.closed()).toBe(1))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('delivers real paired filesystem changes to the worker event window through files.watch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'plugin-file-watch-paired-'))
  await mkdir(join(root, '.orca-board'))
  const runtimeId = 'runtime-paired'
  const opened: unknown[] = []
  let closeWatcher: (() => Promise<void>) | undefined
  subscribe.mockImplementation(
    async (_userData, _environment, _method, params, _timeout, callbacks) => {
      opened.push(params)
      callbacks.onEvent({
        type: 'response',
        response: {
          id: 'watch',
          ok: true,
          result: { type: 'ready', subscriptionId: 'watch' },
          _meta: { runtimeId }
        }
      })
      closeWatcher = await watchRealDirectory(root, (events) => {
        callbacks.onEvent({
          type: 'response',
          response: {
            id: 'watch',
            ok: true,
            result: { type: 'changed', worktree: 'board', events },
            _meta: { runtimeId }
          }
        })
      })
      return { close: () => void closeWatcher?.() }
    }
  )
  try {
    const run = pluginRuntimeFileWatch(unusedLocalRuntime, '/unused', async (_env, method) => ({
      id: method,
      ok: true,
      _meta: { runtimeId },
      result:
        method === 'worktree.show'
          ? { worktree: { id: 'board', path: root, instanceId: 'durable' } }
          : {}
    }))
    const sent: { id: number; event: string; payload: PluginWorkspaceFilesChanged }[] = []
    let id = 0
    const worker = createPluginWorkerEventWindow({
      timeoutMs: 5_000,
      nextId: () => id++,
      send: (eventId, event, payload) => {
        sent.push({
          id: eventId,
          event,
          payload: PLUGIN_EVENT_PAYLOAD_SCHEMAS['workspace.files.changed'].parse(payload)
        })
      },
      kill: (reason) => {
        throw new Error(reason)
      }
    })
    const registry = new PluginWorkspaceFileWatches((_pluginId, payload, delivery) => {
      worker.deliverFile(payload, delivery)
    })
    const pairedRoute: WorkspaceFileRoute = {
      kind: 'runtime',
      environmentId: 'env-paired',
      selector: 'id:board',
      runtimeId,
      instanceId: 'durable'
    }
    const watchId = await registry.start({
      pluginId: 'plugin',
      workspaceId: 'paired-board',
      prefix: '.orca-board',
      route: pairedRoute,
      run
    })
    const waitForEvent = async (kind: PluginWorkspaceFilesChanged['kind']) => {
      let found: (typeof sent)[number] | undefined
      await vi.waitFor(
        () => {
          found = sent.find((packet) => packet.payload.kind === kind)
          expect(found).toBeDefined()
        },
        { timeout: 5_000 }
      )
      if (!found) {
        throw new Error(`missing ${kind} file event`)
      }
      return found
    }
    try {
      const cardPath = join(root, '.orca-board', 'card.md')
      await writeFile(cardPath, 'one')
      const created = await waitForEvent('create')
      expect(created.event).toBe('workspace.files.changed')
      expect(created.payload).toEqual({
        workspaceId: 'paired-board',
        relativePath: '.orca-board/card.md',
        kind: 'create'
      })
      worker.settle(created.id)

      await writeFile(cardPath, 'two')
      const updated = await waitForEvent('update')
      expect(updated.payload).toEqual({
        workspaceId: 'paired-board',
        relativePath: '.orca-board/card.md',
        kind: 'update'
      })
      worker.settle(updated.id)

      await unlink(cardPath)
      const deleted = await waitForEvent('delete')
      expect(deleted.payload).toEqual({
        workspaceId: 'paired-board',
        relativePath: '.orca-board/card.md',
        kind: 'delete'
      })
      worker.settle(deleted.id)
      expect(opened).toEqual([{ worktree: 'id:board', batchCadence: 'interval' }])
    } finally {
      registry.stop('plugin', watchId)
      worker.clear()
      await closeWatcher?.()
      subscribe.mockReset()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('cancels a ready stream on worker exit, ignores late frames and restarts cleanly', async () => {
  vi.useFakeTimers()
  const frames: { emit: (event: unknown) => void; signal: AbortSignal }[] = []
  const events: (PluginWorkspaceFilesChanged & { pluginId: string })[] = []
  const registry = new PluginWorkspaceFileWatches((pluginId, event) => {
    events.push({ pluginId, ...event })
  })
  const run: PluginRuntimeFileWatch = (_route, emit, signal) => {
    frames.push({ emit, signal })
    emit({ type: 'root', rootPath: '/srv/board' })
    emit({ type: 'ready' })
    return new Promise((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true })
    )
  }
  const lifetime1 = new AbortController()
  await registry.start({
    pluginId: 'plugin-a',
    workspaceId: 'board',
    prefix: '.orca-board',
    route,
    run,
    workerLifetime: lifetime1.signal
  })
  lifetime1.abort()
  expect(frames[0].signal.aborted).toBe(true)
  expect(registry.hasPluginWatches('plugin-a')).toBe(false)
  frames[0].emit({
    type: 'changed',
    events: [{ kind: 'update', absolutePath: '/srv/board/.orca-board/late.md' }]
  })
  await vi.advanceTimersByTimeAsync(500)
  expect(events).toEqual([])

  const lifetime2 = new AbortController()
  const second = await registry.start({
    pluginId: 'plugin-a',
    workspaceId: 'board',
    prefix: '.orca-board',
    route,
    run,
    workerLifetime: lifetime2.signal
  })
  expect(frames).toHaveLength(2)
  frames[1].emit({
    type: 'changed',
    events: [{ kind: 'create', absolutePath: '/srv/board/.orca-board/new.md' }]
  })
  await vi.advanceTimersByTimeAsync(150)
  expect(events).toEqual([
    {
      pluginId: 'plugin-a',
      workspaceId: 'board',
      relativePath: '.orca-board/new.md',
      kind: 'create'
    }
  ])
  registry.stop('plugin-a', second)
  expect(frames[1].signal.aborted).toBe(true)
  expect(registry.hasPluginWatches('plugin-a')).toBe(false)
})
