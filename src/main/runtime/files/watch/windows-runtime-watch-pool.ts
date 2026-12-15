import type { FsChangeEvent } from '../../../../shared/file-watch/filesystem-change-event'
import {
  throwIfSignalAborted,
  waitForPromiseWithSignal
} from '../../../../shared/concurrency/abort-signal-reason'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import { isWatcherProcessFailure } from '../../../ipc/filesystem/watcher-process/parcel-watcher-process-failure'
import { watchWindowsRuntimeFileExplorer } from './windows-file-watch'
import {
  notifyRuntimeWatcherEvents,
  notifyRuntimeWatcherInterrupted,
  registerRuntimeWatchedRoot,
  unregisterRuntimeWatchedRoot
} from './runtime-watcher-event-observers'

type Subscriber = {
  onEvents: (events: FsChangeEvent[]) => void
  onError: (error: Error) => void
  preciseEvents: boolean
}

type WindowsRootWatch = {
  rootPath: string
  subscribers: Set<Subscriber>
  close: () => Promise<void>
  closing: Promise<void> | null
  closeError: Error | null
}

export class WindowsRuntimeWatchPool {
  private readonly roots = new Map<string, WindowsRootWatch>()

  async watch(
    rootPath: string,
    onEvents: Subscriber['onEvents'],
    onError: Subscriber['onError'],
    signal?: AbortSignal,
    preciseEvents = false
  ): Promise<() => Promise<void>> {
    throwIfSignalAborted(signal)
    const key = normalizeRuntimePathForComparison(rootPath)
    let root = this.roots.get(key)
    if (root?.closing) {
      await waitForPromiseWithSignal(root.closing, signal)
      return this.watch(rootPath, onEvents, onError, signal, preciseEvents)
    }
    if (root?.closeError) {
      throw root.closeError
    }
    if (!root) {
      root = this.createRoot(key, rootPath)
      this.roots.set(key, root)
    }
    const ownedRoot = root
    const subscriber = { onEvents, onError, preciseEvents }
    ownedRoot.subscribers.add(subscriber)
    let releasePromise: Promise<void> | undefined
    return () => {
      if (releasePromise) {
        return releasePromise
      }
      ownedRoot.subscribers.delete(subscriber)
      if (ownedRoot.subscribers.size > 0) {
        return Promise.resolve()
      }
      const attempt = this.closeRoot(key, ownedRoot)
      releasePromise = attempt
      void attempt.catch(() => {
        releasePromise = undefined
      })
      return attempt
    }
  }

  private createRoot(key: string, rootPath: string): WindowsRootWatch {
    const subscribers = new Set<Subscriber>()
    const close = watchWindowsRuntimeFileExplorer(
      rootPath,
      (events) => {
        notifyRuntimeWatcherEvents(rootPath, events)
        for (const subscriber of Array.from(subscribers)) {
          if (!subscriber.preciseEvents && subscribers.has(subscriber)) {
            subscriber.onEvents(events)
          }
        }
      },
      (error) => {
        if (this.roots.get(key)?.subscribers === subscribers) {
          this.roots.delete(key)
          unregisterRuntimeWatchedRoot(rootPath)
          notifyRuntimeWatcherInterrupted(rootPath)
        }
        const failedSubscribers = Array.from(subscribers)
        subscribers.clear()
        for (const subscriber of failedSubscribers) {
          subscriber.onError(error)
        }
      },
      (event) => {
        for (const subscriber of Array.from(subscribers)) {
          if (subscriber.preciseEvents && subscribers.has(subscriber)) {
            subscriber.onEvents([event])
          }
        }
      }
    )
    registerRuntimeWatchedRoot(rootPath)
    return { rootPath, subscribers, close, closing: null, closeError: null }
  }

  private closeRoot(key: string, root: WindowsRootWatch): Promise<void> {
    if (root.closing) {
      return root.closing
    }
    const forget = (): void => {
      if (this.roots.get(key) === root) {
        this.roots.delete(key)
        unregisterRuntimeWatchedRoot(root.rootPath)
        notifyRuntimeWatcherInterrupted(root.rootPath)
      }
    }
    const attempt = root.close().then(forget)
    root.closing = attempt
    void attempt.catch((error: unknown) => {
      root.closeError = error instanceof Error ? error : new Error(String(error))
      // A timed-out close still owns native locks until its physical exit.
      root.closing =
        isWatcherProcessFailure(error) && error.physicalExit
          ? error.physicalExit.then(forget)
          : null
    })
    return attempt
  }
}
