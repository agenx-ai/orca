import { posix, win32 } from 'node:path'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import { isPluginJsonObject } from '../../../shared/plugins/manifest/plugin-json-object'
import type { PluginWorkspaceFilesChanged } from '../../../shared/plugins/events/plugin-events'
import type { PluginFileWatchDelivery } from '../workers/parent-process/plugin-file-event-mailbox'
import { isPluginWorkspaceFilePath } from '../../../shared/plugins/workers/plugin-host-api-workspace-files'

const BATCH_MS = 150
const MAX_BATCH_WAIT_MS = 500
const ECHO_WINDOW_MS = 2_000
const MAX_PENDING_PATHS = 4096
// Stay well below the worker's 64 pending event limit during burst delivery.
const MAX_DELIVERY_PATHS = 16

type ChangeKind = 'create' | 'update' | 'delete'
type InvalidationKind = Exclude<PluginWorkspaceFilesChanged['kind'], ChangeKind>
export type VerifyFileWriteEcho = (signal: AbortSignal) => Promise<boolean>
type WriteEcho = {
  written: Promise<boolean>
  verify: VerifyFileWriteEcho
  expiresAt: number
}
export type DeliverPluginFileWatch = (
  pluginId: string,
  payload: PluginWorkspaceFilesChanged,
  delivery: PluginFileWatchDelivery
) => void

export type PluginFileWatchRecipient = {
  watchId: string
  isCurrent: (terminal: boolean) => boolean
  pluginId: string
  workspaceId: string
  prefix: string
  echoes: Map<string, WriteEcho>
  checks: Map<string, AbortController>
}

export function clearWatchRecipientEchoes(sub: PluginFileWatchRecipient): void {
  sub.echoes.clear()
  for (const check of sub.checks.values()) {
    check.abort()
  }
  sub.checks.clear()
}

function contains(prefix: string, path: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

function relativeToRoot(root: string, absolutePath: unknown): string | null {
  // Use the provider's path syntax, not the desktop platform's.
  const path = root.startsWith('/') ? posix : win32
  if (typeof absolutePath !== 'string' || !path.isAbsolute(absolutePath)) {
    return null
  }
  const relative = path.relative(root, absolutePath).split(path.sep).join('/')
  return relative === '' || isPluginWorkspaceFilePath(relative) ? relative : null
}

export class PluginWorkspaceFileWatchBatch {
  private readonly pending = new Map<string, ChangeKind>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private queuedAt: number | undefined

  constructor(
    private readonly subscribers: ReadonlySet<PluginFileWatchRecipient>,
    private readonly deliver: DeliverPluginFileWatch
  ) {}

  trackWrite(
    pluginId: string,
    path: string,
    written: Promise<boolean>,
    verify: VerifyFileWriteEcho
  ): void {
    for (const watcher of this.subscribers) {
      if (watcher.pluginId !== pluginId || !contains(watcher.prefix, path)) {
        continue
      }
      const echo = { written, verify, expiresAt: Infinity }
      watcher.echoes.delete(path)
      if (watcher.echoes.size >= 128) {
        const oldest = watcher.echoes.keys().next().value
        if (oldest !== undefined) {
          watcher.echoes.delete(oldest)
        }
      }
      watcher.echoes.set(path, echo)
      void written.then((ok) => {
        echo.expiresAt = ok ? Date.now() + ECHO_WINDOW_MS : 0
      })
    }
  }

  clear(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.queuedAt = undefined
    this.pending.clear()
  }

  private send(
    sub: PluginFileWatchRecipient,
    kind: PluginWorkspaceFilesChanged['kind'],
    path: string
  ): void {
    this.deliver(
      sub.pluginId,
      { workspaceId: sub.workspaceId, relativePath: path, kind },
      {
        watchId: sub.watchId,
        prefix: sub.prefix,
        isCurrent: () => sub.isCurrent(kind === 'unavailable')
      }
    )
  }

  invalidate(kind: InvalidationKind): void {
    this.clear()
    for (const sub of this.subscribers) {
      clearWatchRecipientEchoes(sub)
      this.send(sub, kind, sub.prefix)
    }
  }

  queue(
    root: string,
    events: readonly unknown[],
    signal: AbortSignal,
    reportedRoot: boolean
  ): void {
    let queued = false
    for (const raw of events) {
      const event = isPluginJsonObject(raw) ? raw : undefined
      if (event?.kind === 'overflow') {
        this.invalidate('overflow')
        return
      }
      if (
        reportedRoot &&
        raw &&
        (relativeToRoot(root, event?.absolutePath) === null ||
          (event?.oldAbsolutePath !== undefined &&
            relativeToRoot(root, event.oldAbsolutePath) === null))
      ) {
        // Older streams may watch a realpath while worktree.show names its symlink. Never guess the mapping.
        this.invalidate('overflow')
        return
      }
      switch (event?.kind) {
        case 'rename':
          queued = this.queuePath(relativeToRoot(root, event.oldAbsolutePath), 'delete') || queued
          queued =
            this.queuePath(
              relativeToRoot(root, event.absolutePath),
              event.oldAbsolutePath === undefined ? 'update' : 'create',
              true
            ) || queued
          break
        case 'create':
        case 'update':
        case 'delete':
          queued = this.queuePath(relativeToRoot(root, event.absolutePath), event.kind) || queued
          break
      }
      if (this.pending.size > MAX_PENDING_PATHS) {
        this.invalidate('overflow')
        return
      }
    }
    if (queued && this.pending.size > 0) {
      const now = Date.now()
      this.queuedAt ??= now
      const wait = Math.min(BATCH_MS, MAX_BATCH_WAIT_MS - (now - this.queuedAt))
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.flush(signal), wait)
      this.timer.unref?.()
    }
  }

  private queuePath(path: string | null, kind: ChangeKind, renamed = false): boolean {
    if (path === null) {
      return false
    }
    if (path === '' && kind !== 'update') {
      this.invalidate('overflow')
      return false
    }
    let interesting = false
    for (const sub of this.subscribers) {
      if (contains(sub.prefix, path)) {
        sub.checks.get(path)?.abort()
        sub.checks.delete(path)
        interesting = true
      } else if ((renamed || kind !== 'update') && contains(path, sub.prefix)) {
        // A renamed/deleted ancestor can remove the watched directory without a child event.
        clearWatchRecipientEchoes(sub)
        this.send(sub, 'overflow', sub.prefix)
      }
    }
    if (interesting) {
      const previous = this.pending.get(path)
      const merged =
        previous === 'create' && kind === 'update'
          ? 'create'
          : previous === 'delete' && kind === 'create'
            ? 'update'
            : kind
      this.pending.set(path, merged)
    }
    return interesting
  }

  private flush(signal: AbortSignal): void {
    const pending = [...this.pending]
    this.clear()
    if (signal.aborted) {
      return
    }
    for (const sub of this.subscribers) {
      const matched = pending.filter(([path]) => contains(sub.prefix, path))
      if (matched.length > MAX_DELIVERY_PATHS) {
        clearWatchRecipientEchoes(sub)
        this.send(sub, 'overflow', sub.prefix)
        continue
      }
      for (const [path, kind] of matched) {
        const echo = sub.echoes.get(path)
        if (kind === 'delete' || !echo || echo.expiresAt < Date.now()) {
          sub.echoes.delete(path)
          this.send(sub, kind, path)
          continue
        }
        const check = new AbortController()
        sub.checks.set(path, check)
        const checkSignal = AbortSignal.any([signal, check.signal])
        void waitForPromiseWithSignal(echo.written, checkSignal)
          .then((ok) => ok && !checkSignal.aborted && echo.verify(checkSignal))
          .catch(() => false)
          .then((own) => {
            if (!checkSignal.aborted && sub.checks.get(path) === check) {
              sub.checks.delete(path)
              if (!own) {
                if (sub.echoes.get(path) === echo) {
                  sub.echoes.delete(path)
                }
                this.send(sub, kind, path)
              }
            }
          })
      }
    }
  }
}
