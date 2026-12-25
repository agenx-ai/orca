import { randomUUID } from 'node:crypto'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import { isPluginJsonObject } from '../../../shared/plugins/manifest/plugin-json-object'
import {
  PluginFileWatchUnavailable,
  WATCH_UNAVAILABLE,
  type PluginRuntimeFileWatch
} from '../runtime/plugin-runtime-file-watch'
import { PluginHostCallError } from '../workers/host-api/plugin-host-call-scope'
import type { WorkspaceFileRoute } from '../workers/host-api/plugin-workspace-file-route'
import {
  invalidateWatchedPairedWorkspace,
  rememberWatchedPairedWorkspace
} from '../workers/host-api/plugin-workspace-file-paired-route'

import {
  PluginWorkspaceFileWatchBatch,
  clearWatchRecipientEchoes,
  type PluginFileWatchRecipient,
  type DeliverPluginFileWatch,
  type VerifyFileWriteEcho
} from './plugin-workspace-file-watch-batch'

import {
  RUNTIME_FILE_WATCH_CRAWL_TIMEOUT_MS,
  RUNTIME_FILE_WATCH_MAX_SETUP_ATTEMPTS
} from '../../../shared/file-watch/runtime-file-watch-limits'

// Native setup may retry a cold crawl; leave room for paired discovery and authentication.
const READY_TIMEOUT_MS =
  RUNTIME_FILE_WATCH_CRAWL_TIMEOUT_MS * RUNTIME_FILE_WATCH_MAX_SETUP_ATTEMPTS + 45_000

function newReadiness(): PromiseWithResolvers<void> {
  const readiness = Promise.withResolvers<void>()
  // Reconnects keep existing subscribers but may have nobody awaiting readiness.
  void readiness.promise.catch(() => undefined)
  return readiness
}

type Subscriber = PluginFileWatchRecipient & {
  stream: Stream
  unbindWorker: () => void
}
type Stream = {
  subscribers: Set<Subscriber>
  route: WorkspaceFileRoute
  readiness: PromiseWithResolvers<void>
  attempt: AbortController | null
  retry: ReturnType<typeof setTimeout> | undefined
  batch: PluginWorkspaceFileWatchBatch
  ready: boolean
  started: boolean
  failures: number
}

function routeKey(route: WorkspaceFileRoute): string {
  return route.kind === 'local'
    ? JSON.stringify(['local', route.rootPath])
    : JSON.stringify([route.environmentId, route.instanceId ?? route.selector])
}

export class PluginWorkspaceFileWatches {
  private readonly streams = new Map<string, Stream>()
  private readonly watches = new Map<string, Subscriber>()

  constructor(private readonly deliver: DeliverPluginFileWatch) {}

  async start(options: {
    pluginId: string
    workspaceId: string
    prefix: string
    route: WorkspaceFileRoute
    run: PluginRuntimeFileWatch
    signal?: AbortSignal
    workerLifetime?: AbortSignal
  }): Promise<string> {
    const { pluginId, workspaceId, prefix, route, run, signal, workerLifetime } = options
    signal?.throwIfAborted()
    workerLifetime?.throwIfAborted()
    const key = routeKey(route)
    let stream = this.findStream(route)
    if (stream?.started && !stream.ready) {
      throw new PluginHostCallError('unavailable', 'The workspace file watch is reconnecting.')
    }
    const fresh = !stream
    if (!stream) {
      const subscribers = new Set<Subscriber>()
      stream = {
        subscribers,
        route,
        readiness: newReadiness(),
        attempt: null,
        retry: undefined,
        batch: new PluginWorkspaceFileWatchBatch(subscribers, this.deliver),
        ready: false,
        started: false,
        failures: 0
      }
      this.streams.set(key, stream)
    }
    const subscriber: Subscriber = {
      watchId: randomUUID(),
      pluginId,
      workspaceId,
      prefix,
      stream,
      echoes: new Map(),
      checks: new Map(),
      isCurrent: (terminal) =>
        !workerLifetime?.aborted &&
        (this.watches.has(subscriber.watchId) ||
          (terminal &&
            ![...this.watches.values()].some(
              (active) => active.pluginId === pluginId && active.workspaceId === workspaceId
            ))),
      unbindWorker: () => workerLifetime?.removeEventListener('abort', stop)
    }
    const stop = (): void => this.remove(subscriber)
    workerLifetime?.addEventListener('abort', stop, { once: true })
    stream.subscribers.add(subscriber)
    for (const old of this.watches.values()) {
      if (old.pluginId === pluginId && old.workspaceId === workspaceId) {
        this.remove(old)
      }
    }
    this.watches.set(subscriber.watchId, subscriber)
    if (fresh) {
      this.open(key, stream, run)
    }
    try {
      await waitForPromiseWithSignal(
        stream.readiness.promise,
        signal && workerLifetime
          ? AbortSignal.any([signal, workerLifetime])
          : (signal ?? workerLifetime)
      )
      if (!this.watches.has(subscriber.watchId)) {
        throw new PluginHostCallError('unavailable', 'The file watch was stopped or replaced.')
      }
      rememberWatchedPairedWorkspace(workspaceId, stream.route)
      return subscriber.watchId
    } catch (error) {
      this.remove(subscriber)
      throw error
    }
  }

  stop(pluginId: string, watchId: string): void {
    const subscriber = this.watches.get(watchId)
    if (subscriber?.pluginId === pluginId) {
      this.remove(subscriber)
    }
  }

  hasPluginWatches(pluginId: string): boolean {
    return Array.from(this.watches.values()).some((subscriber) => subscriber.pluginId === pluginId)
  }

  trackWrite(
    pluginId: string,
    route: WorkspaceFileRoute,
    path: string,
    written: Promise<boolean>,
    verify: VerifyFileWriteEcho
  ): void {
    const stream = this.findStream(route)
    if (!stream?.ready) {
      return
    }
    stream.batch.trackWrite(pluginId, path, written, verify)
  }

  private findStream(route: WorkspaceFileRoute): Stream | undefined {
    const key = routeKey(route)
    return (
      this.streams.get(key) ??
      [...this.streams.values()].find((stream) => routeKey(stream.route) === key)
    )
  }

  private remove(subscriber: Subscriber): void {
    if (!this.watches.delete(subscriber.watchId)) {
      return
    }
    const { stream } = subscriber
    subscriber.unbindWorker()
    stream.subscribers.delete(subscriber)
    if (
      ![...stream.subscribers].some(({ workspaceId }) => workspaceId === subscriber.workspaceId)
    ) {
      invalidateWatchedPairedWorkspace(subscriber.workspaceId, stream.route)
    }
    clearWatchRecipientEchoes(subscriber)
    if (stream.subscribers.size === 0) {
      for (const [key, active] of this.streams) {
        if (active === stream) {
          this.streams.delete(key)
          break
        }
      }
      clearTimeout(stream.retry)
      stream.batch.clear()
      stream.attempt?.abort()
      stream.readiness.reject(new PluginHostCallError('unavailable', 'The file watch was stopped.'))
    }
  }

  private open(key: string, stream: Stream, run: PluginRuntimeFileWatch) {
    const controller = new AbortController()
    stream.attempt = controller
    let root: string | undefined
    let reportedRoot = false
    let validatedRoute = stream.route
    const fail = (error?: unknown): void => {
      if (controller.signal.aborted) {
        return
      }
      clearTimeout(timeout)
      controller.abort()
      stream.ready = false
      if (stream.started) {
        for (const subscriber of stream.subscribers) {
          invalidateWatchedPairedWorkspace(subscriber.workspaceId, stream.route, true)
        }
      }
      if (this.streams.get(key) !== stream) {
        return
      }
      if (!stream.started || error instanceof PluginFileWatchUnavailable) {
        const message =
          error instanceof PluginFileWatchUnavailable ? error.message : WATCH_UNAVAILABLE
        stream.readiness.reject(new PluginHostCallError('unavailable', message))
        if (stream.started) {
          stream.batch.invalidate('unavailable')
        }
        for (const subscriber of stream.subscribers) {
          this.remove(subscriber)
        }
        return
      }
      if (stream.failures === 0) {
        stream.readiness = newReadiness()
        stream.batch.invalidate('disconnected')
      }
      const delay = Math.min(1_000 * 2 ** stream.failures++, 10_000)
      stream.retry = setTimeout(() => this.open(key, stream, run), delay)
      stream.retry.unref?.()
    }
    const timeout = setTimeout(() => fail(), READY_TIMEOUT_MS)
    timeout.unref?.()
    controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true })
    const onEvent = (event: unknown): void => {
      if (controller.signal.aborted || !isPluginJsonObject(event)) {
        return
      }
      if (event.type === 'root' && typeof event.rootPath === 'string') {
        const changedRoot = stream.ready && root !== event.rootPath
        root = event.rootPath
        reportedRoot = event.reported === true
        if (changedRoot) {
          stream.batch.invalidate('resync')
        }
      } else if (event.type === 'ready' && !stream.ready) {
        if (!root) {
          fail(new PluginFileWatchUnavailable(WATCH_UNAVAILABLE))
          return
        }
        clearTimeout(timeout)
        stream.route = validatedRoute
        for (const subscriber of stream.subscribers) {
          rememberWatchedPairedWorkspace(subscriber.workspaceId, validatedRoute)
        }
        stream.ready = true
        stream.failures = 0
        if (stream.started) {
          stream.batch.invalidate('resync')
        } else {
          stream.started = true
        }
        stream.readiness.resolve()
      } else if (event.type === 'removed') {
        fail(new PluginFileWatchUnavailable(WATCH_UNAVAILABLE))
      } else if (event.type === 'error' || event.type === 'end') {
        fail()
      } else if (event.type === 'changed' && stream.ready && root && Array.isArray(event.events)) {
        stream.batch.queue(root, event.events, controller.signal, reportedRoot)
      }
    }
    void run(stream.route, onEvent, controller.signal, {
      reconnect: stream.started,
      bindRoute: (route) => {
        validatedRoute = route
      }
    }).then(() => fail(), fail)
  }
}
