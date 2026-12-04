import {
  prepareQuickOpenFiles,
  rankQuickOpenFilesWithCount,
  type QuickOpenIndexedFile
} from '../../../../shared/quick-open/quick-open-path-search'
import { FileInventoryCapacityError } from '../../../../shared/file-listing/file-inventory-budget'
import {
  isPathInsideOrEqual,
  relativePathInsideRoot
} from '../../../../shared/file-access/cross-platform-path'
import { fileListingCancellationError } from '../../../../shared/file-listing/file-listing-cancellation'
import { listQuickOpenFiles } from '../../../ipc/filesystem/search/filesystem-list-files'
import { searchQuickOpenFilePaths as searchHostQuickOpenFilePaths } from '../../../ipc/filesystem/search/filesystem-search-file-paths'
import type { RuntimeLocalFileHost } from '../file-target'

type RuntimeFileSearchStore = ReturnType<RuntimeLocalFileHost['requireStore']>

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

export function buildQuickOpenInventoryCacheKey(args: {
  executionHostId: string
  worktreeId: string
  rootPath: string
  includeIgnored: boolean
  followSymlinks: boolean
  excludePaths?: readonly string[]
}): string {
  const excludes = args.excludePaths?.length ? [...new Set(args.excludePaths)].sort() : []
  return JSON.stringify([
    args.executionHostId,
    args.worktreeId,
    args.rootPath,
    args.includeIgnored,
    args.followSymlinks,
    excludes
  ])
}

export function rankQuickOpenInventorySnapshot(args: {
  query: string
  trimmedQuery: string
  limit: number
  snapshot: QuickOpenInventorySnapshot
}): { paths: string[]; totalCount: number; truncated: boolean } {
  const { query, trimmedQuery, limit, snapshot } = args
  if (!trimmedQuery) {
    return {
      paths: snapshot.paths.slice(0, limit),
      totalCount: snapshot.paths.length,
      truncated: snapshot.paths.length > limit
    }
  }
  const indexed = snapshot.indexedFiles ?? prepareQuickOpenFiles(snapshot.paths)
  const ranked = rankQuickOpenFilesWithCount(query, indexed, limit)
  return {
    paths: ranked.results.map((item) => item.path),
    totalCount: ranked.totalCount,
    truncated: ranked.totalCount > limit
  }
}

type InventorySnapshotReader = {
  getSnapshot(args: {
    key: string
    rootPath: string
    scan: (signal: AbortSignal) => Promise<string[]>
    signal?: AbortSignal
    requireIndexed?: boolean
  }): Promise<QuickOpenInventorySnapshot>
  runFallbackScan?<T>(scan: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T>
}

export async function searchCachedQuickOpenPaths(args: {
  cache: InventorySnapshotReader
  executionHostId: string
  worktreeId: string
  rootPath: string
  store: RuntimeFileSearchStore
  query: string
  trimmedQuery: string
  limit: number
  excludePaths?: string[]
  signal?: AbortSignal
  includeIgnored: boolean
  followSymlinks: boolean
}): Promise<{ paths: string[]; totalCount: number; truncated: boolean }> {
  const key = buildQuickOpenInventoryCacheKey(args)
  try {
    const snapshot = await args.cache.getSnapshot({
      key,
      rootPath: args.rootPath,
      signal: args.signal,
      requireIndexed: args.trimmedQuery.length > 0,
      scan: (scanSignal) =>
        listQuickOpenFiles(
          args.rootPath,
          args.store,
          args.excludePaths,
          scanSignal,
          undefined,
          undefined,
          undefined,
          { includeIgnored: args.includeIgnored, followSymlinks: args.followSymlinks }
        )
    })
    return rankQuickOpenInventorySnapshot({
      query: args.query,
      trimmedQuery: args.trimmedQuery,
      limit: args.limit,
      snapshot
    })
  } catch (error) {
    if (!(error instanceof FileInventoryCapacityError)) {
      throw error
    }
    const runFallback = (fallbackSignal?: AbortSignal) => {
      if (!args.trimmedQuery) {
        return listQuickOpenFiles(
          args.rootPath,
          args.store,
          args.excludePaths,
          fallbackSignal,
          args.limit + 1,
          undefined,
          undefined,
          { includeIgnored: args.includeIgnored, followSymlinks: args.followSymlinks }
        ).then((fallbackPaths) => ({
          paths: fallbackPaths.slice(0, args.limit),
          totalCount: fallbackPaths.length,
          truncated: fallbackPaths.length > args.limit
        }))
      }
      return searchHostQuickOpenFilePaths(args.rootPath, args.store, {
        includeIgnored: args.includeIgnored,
        followSymlinks: args.followSymlinks,
        query: args.query,
        limit: args.limit,
        excludePaths: args.excludePaths,
        signal: fallbackSignal
      })
    }
    return args.cache.runFallbackScan
      ? args.cache.runFallbackScan(runFallback, args.signal)
      : runFallback(args.signal)
  }
}
