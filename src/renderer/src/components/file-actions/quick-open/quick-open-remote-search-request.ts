import { FILES_SEARCH_PATHS_CACHED_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { QUICK_OPEN_LISTING_MAX_RESULTS } from '../../../../../shared/quick-open/quick-open-listing-limits'
import { runtimeEnvironmentSupportsCapabilities } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import {
  listRuntimeFiles,
  searchRuntimeFilePaths
} from '@/runtime/files/search/runtime-file-search-client'
import { debounceRuntimeFileRequest } from '@/runtime/files/runtime-file-request-debounce'

export const REMOTE_CACHED_SEARCH_DEBOUNCE_MS = 25
export const REMOTE_UNCACHED_SEARCH_DEBOUNCE_MS = 120
export const REMOTE_QUICK_OPEN_SEARCH_MAX_LIMIT = 32

export type QuickOpenFetchResult = {
  files: string[]
  truncated: boolean
}

export async function supportsRemoteCachedQuickOpenSearch(
  runtimeEnvironmentId: string | null
): Promise<boolean> {
  if (!runtimeEnvironmentId) {
    return false
  }
  const [supported] = await runtimeEnvironmentSupportsCapabilities(
    runtimeEnvironmentId,
    [FILES_SEARCH_PATHS_CACHED_RUNTIME_CAPABILITY],
    2_000,
    [FILES_SEARCH_PATHS_CACHED_RUNTIME_CAPABILITY]
  ).catch(() => [false])
  return supported === true
}

export async function runQuickOpenRemotePathSearch(args: {
  context: RuntimeFileOperationArgs
  query: string
  limit: number
  debounceMs: number
  includeIgnored: boolean
  followSymlinks: boolean
  excludePaths?: string[]
  requestToken?: string
  signal: AbortSignal
}): Promise<QuickOpenFetchResult> {
  const execute = () =>
    searchRuntimeFilePaths(args.context, {
      includeIgnored: args.includeIgnored,
      ...(args.includeIgnored === false ? { allowLegacyIncludeIgnored: true } : {}),
      followSymlinks: args.followSymlinks,
      query: args.query,
      limit: args.limit,
      excludePaths: args.excludePaths,
      ...(args.requestToken ? { requestToken: args.requestToken } : {}),
      signal: args.signal
    })

  return args.debounceMs > 0
    ? debounceRuntimeFileRequest(args.debounceMs, args.signal, execute)
    : execute()
}

export async function executeQuickOpenListingRequest(args: {
  context: RuntimeFileOperationArgs
  worktreePath: string
  runtimeEnvironmentId: string | null
  connectionId?: string
  usesRuntimePathSearch: boolean
  remoteQuery: string
  hostNameFilter: string
  retainPreviousResults: boolean
  includeIgnored: boolean
  followSymlinks: boolean
  excludePaths?: string[]
  requestToken: string
  signal: AbortSignal
}): Promise<QuickOpenFetchResult> {
  const listFiles = (nameFilter?: string) =>
    listRuntimeFiles(args.context, {
      includeIgnored: args.includeIgnored,
      ...(args.includeIgnored === false ? { allowLegacyIncludeIgnored: true } : {}),
      followSymlinks: args.followSymlinks,
      rootPath: args.worktreePath,
      excludePaths: args.excludePaths,
      requestToken: args.requestToken,
      maxResults: QUICK_OPEN_LISTING_MAX_RESULTS,
      ...(nameFilter ? { nameFilter } : {}),
      signal: args.signal
    }).then((files) => ({
      // A full caller-capped page may have more paths; surface possible truncation instead of silently calling it complete (#12547).
      files,
      truncated: files.length >= QUICK_OPEN_LISTING_MAX_RESULTS
    }))

  if (args.usesRuntimePathSearch) {
    const cachedSearchSupported = await supportsRemoteCachedQuickOpenSearch(
      args.runtimeEnvironmentId
    )
    if (args.remoteQuery.length > 0) {
      return runQuickOpenRemotePathSearch({
        context: args.context,
        query: args.remoteQuery,
        limit: REMOTE_QUICK_OPEN_SEARCH_MAX_LIMIT,
        debounceMs: cachedSearchSupported
          ? REMOTE_CACHED_SEARCH_DEBOUNCE_MS
          : REMOTE_UNCACHED_SEARCH_DEBOUNCE_MS,
        includeIgnored: args.includeIgnored,
        followSymlinks: args.followSymlinks,
        excludePaths: args.excludePaths,
        ...(args.connectionId ? { requestToken: args.requestToken } : {}),
        signal: args.signal
      })
    }
    if (cachedSearchSupported && args.retainPreviousResults) {
      return runQuickOpenRemotePathSearch({
        context: args.context,
        query: '',
        limit: REMOTE_QUICK_OPEN_SEARCH_MAX_LIMIT,
        debounceMs: 0,
        includeIgnored: args.includeIgnored,
        followSymlinks: args.followSymlinks,
        excludePaths: args.excludePaths,
        signal: args.signal
      })
    }
  }
  if (args.hostNameFilter) {
    return debounceRuntimeFileRequest(REMOTE_UNCACHED_SEARCH_DEBOUNCE_MS, args.signal, () =>
      listFiles(args.hostNameFilter)
    )
  }
  return listFiles()
}
