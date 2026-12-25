import {
  prepareQuickOpenFiles,
  rankQuickOpenFilesWithCount
} from '../../../../shared/quick-open/quick-open-path-search'
import { FileInventoryCapacityError } from '../../../../shared/file-listing/file-inventory-budget'
import { listQuickOpenFiles } from '../../../ipc/filesystem/search/filesystem-list-files'
import { searchQuickOpenFilePaths as searchHostQuickOpenFilePaths } from '../../../ipc/filesystem/search/filesystem-search-file-paths'
import type { RuntimeLocalFileHost } from '../file-target'
import type { QuickOpenInventorySnapshot } from './quick-open-inventory-cache-entry'

type RuntimeFileSearchStore = ReturnType<RuntimeLocalFileHost['requireStore']>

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
