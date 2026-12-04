import * as path from 'node:path'
import type { FsChangeEvent } from '../../../../shared/file-watch/filesystem-change-event'
import {
  isWindowsAbsolutePathLike,
  normalizeRuntimePathForComparison
} from '../../../../shared/file-access/cross-platform-path'

/** Observe existing runtime watcher subscriptions without starting or retaining OS watchers. */
export type RuntimeWatcherEventObserver = {
  onEvents(rootPath: string, events: readonly FsChangeEvent[]): void
  onInterrupted(rootPath: string): void
}

const observers = new Set<RuntimeWatcherEventObserver>()
const activeWatchRoots = new Map<string, number>()

export function observeRuntimeWatcherEvents(observer: RuntimeWatcherEventObserver): () => void {
  observers.add(observer)
  return () => observers.delete(observer)
}

export function registerRuntimeWatchedRoot(rootPath: string): void {
  const key = normalizeRuntimePathForComparison(rootPath)
  activeWatchRoots.set(key, (activeWatchRoots.get(key) ?? 0) + 1)
}

export function unregisterRuntimeWatchedRoot(rootPath: string): void {
  const key = normalizeRuntimePathForComparison(rootPath)
  const count = activeWatchRoots.get(key) ?? 0
  if (count <= 1) {
    activeWatchRoots.delete(key)
  } else {
    activeWatchRoots.set(key, count - 1)
  }
}

export function notifyRuntimeWatcherEvents(
  rootPath: string,
  events: readonly FsChangeEvent[]
): void {
  for (const observer of observers) {
    observer.onEvents(rootPath, events)
  }
}

export function notifyRuntimeWatcherInterrupted(rootPath: string): void {
  for (const observer of observers) {
    observer.onInterrupted(rootPath)
  }
}

export function hasCoveringRuntimeWatchRoot(targetPath: string): boolean {
  if (activeWatchRoots.size === 0) {
    return false
  }
  const pathApi = isWindowsAbsolutePathLike(targetPath) ? path.win32 : path.posix
  let current = pathApi.resolve(targetPath)
  while (true) {
    if (activeWatchRoots.has(normalizeRuntimePathForComparison(current))) {
      return true
    }
    const parent = pathApi.dirname(current)
    if (parent === current) {
      return false
    }
    current = parent
  }
}
