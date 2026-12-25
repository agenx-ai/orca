import type { QuickOpenIndexedFile } from '../../../../shared/quick-open/quick-open-path-search'
import {
  isPathInsideOrEqual,
  relativePathInsideRoot
} from '../../../../shared/file-access/cross-platform-path'
import { fileListingCancellationError } from '../../../../shared/file-listing/file-listing-cancellation'

export type QuickOpenInventoryWatchEvent = {
  kind: 'create' | 'update' | 'delete' | 'rename' | 'overflow'
  absolutePath: string
}

export type QuickOpenInventorySnapshot = {
  paths: readonly string[]
  indexedFiles: readonly QuickOpenIndexedFile[] | null
}

export type QuickOpenFileInventoryCacheOptions = {
  maxEntries?: number
  maxTotalBytes?: number
  maxConcurrentColdScans?: number
  unwatchedTtlMs?: number
  watchedSafetyTtlMs?: number
  rebuildDebounceMs?: number
  hasCoveringWatchRoot?: (rootPath: string) => boolean
  now?: () => number
}

export type QuickOpenInventoryCacheEntry = {
  key: string
  rootPath: string
  paths: string[] | null
  indexedFiles: QuickOpenIndexedFile[] | null
  estimatedBytes: number
  completedAt: number
  coveredByWatchAtScan: boolean
  capacityExceeded: boolean
  dirty: boolean
  mutationVersion: number
  scan: Promise<string[]> | null
  scanStartedVersion: number
  scanController: AbortController | null
  activeWaiters: number
  scanFn: (signal: AbortSignal) => Promise<string[]>
  rebuildTimer: ReturnType<typeof setTimeout> | null
}

export function createQuickOpenInventoryCacheEntry(
  key: string,
  rootPath: string,
  scanFn: (signal: AbortSignal) => Promise<string[]>,
  mutationVersion = 0
): QuickOpenInventoryCacheEntry {
  return {
    key,
    rootPath,
    paths: null,
    indexedFiles: null,
    estimatedBytes: 0,
    completedAt: 0,
    coveredByWatchAtScan: false,
    capacityExceeded: false,
    dirty: false,
    mutationVersion,
    scan: null,
    scanStartedVersion: 0,
    scanController: null,
    activeWaiters: 0,
    scanFn,
    rebuildTimer: null
  }
}

const IGNORE_RULE_BASENAMES = new Set(['.gitignore', '.ignore', '.rgignore'])

function isIgnoreRuleRelativePath(lowerRelativePath: string): boolean {
  if (!lowerRelativePath) {
    return false
  }
  if (
    lowerRelativePath === '.git/info/exclude' ||
    lowerRelativePath.endsWith('/.git/info/exclude')
  ) {
    return true
  }
  const lastSlash = lowerRelativePath.lastIndexOf('/')
  return IGNORE_RULE_BASENAMES.has(
    lastSlash === -1 ? lowerRelativePath : lowerRelativePath.slice(lastSlash + 1)
  )
}

function isGitInternalRelativePath(lowerRelativePath: string): boolean {
  return (
    lowerRelativePath === '.git' ||
    lowerRelativePath.startsWith('.git/') ||
    lowerRelativePath.includes('/.git/')
  )
}

export function watchRootOverlapsEntry(entryRootPath: string, watchRootPath: string): boolean {
  return (
    isPathInsideOrEqual(watchRootPath, entryRootPath) ||
    isPathInsideOrEqual(entryRootPath, watchRootPath)
  )
}

export function watchEventsAffectEntry(
  entryRootPath: string,
  events: readonly QuickOpenInventoryWatchEvent[]
): boolean {
  for (const event of events) {
    if (event.kind === 'overflow') {
      return true
    }
    const relative = relativePathInsideRoot(entryRootPath, event.absolutePath)
    if (relative === null) {
      continue
    }
    const lowerRelative = relative.toLowerCase()
    if (isIgnoreRuleRelativePath(lowerRelative)) {
      return true
    }
    if (
      (event.kind === 'create' || event.kind === 'delete' || event.kind === 'rename') &&
      !isGitInternalRelativePath(lowerRelative)
    ) {
      return true
    }
  }
  return false
}

export function awaitWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise
  }
  if (signal.aborted) {
    return Promise.reject(fileListingCancellationError(signal))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(fileListingCancellationError(signal))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      }
    )
  })
}
