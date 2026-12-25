import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { getRuntimeFileListTarget, useKeyedExcludeRequest } from './quick-open-file-list-target'

import {
  mergeQuickOpenRecentCandidates,
  clearQuickOpenRecentCache,
  useQuickOpenRecentCache
} from './quick-open-recent-validation'
import { useEffect, useMemo, useRef, useState } from 'react'

import { createNonSecureContextUuid as createBrowserUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { isQuickOpenRemoteQueryTooLarge } from '../../../../../shared/quick-open/quick-open-path-search'
import { cancelRuntimeFileList } from '@/runtime/files/search/runtime-file-search-client'
import { splitFileNameFilterTokens } from '../../../../../shared/file-listing/file-name-filter-tokens'
import {
  nextCappedLocalListing,
  type CappedLocalListing
} from '@/components/file-actions/quick-open/quick-open-capped-local-listing'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  getCachedQuickOpenListing,
  NO_LISTING,
  resolveQuickOpenListing,
  setCachedQuickOpenListing
} from './quick-open-renderer-listing-cache'
import { executeQuickOpenListingRequest } from './quick-open-remote-search-request'
import { unwrapIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { useFileListWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { useWorktreesForRepo } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import type { FileExplorerOperationOwner } from '@/components/right-sidebar/file-explorer/tree/file-explorer-types'
import {
  getFileExplorerOwnerUnresolvedMessage,
  getFileExplorerOperationRoute,
  useFileListOperationOwner
} from '@/components/right-sidebar/file-explorer/navigation/file-explorer-operation-owner'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'

export type RuntimeFileListState = {
  files: string[]
  loading: boolean
  refreshing?: boolean
  loadError: string | null
  recentError?: string | null
  truncated?: boolean
  operationOwner?: FileExplorerOperationOwner
  /** The host never listed this query (too large for a remote path search), so empty is not a miss. */
  querySkipped?: boolean
}

export function cleanRuntimeFileListError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  // Main's typed refusals (WslDistroStoppedError: …) arrive with their class name; drop it too.
  return unwrapIpcErrorMessage(raw) ?? raw
}

export function useRuntimeFileListForWorktree({
  enabled,
  worktreeId,
  query,
  hostFilterWhenCapped = false,
  retainPreviousResults = false,
  recentPaths,
  refreshNonce = 0
}: {
  enabled: boolean
  worktreeId: string | null
  query?: string
  recentPaths?: readonly string[]
  /** When a local listing hits its cap, re-list with `query` applied as the Explorer name filter on the host. */
  hostFilterWhenCapped?: boolean
  /** Keep the cached or previous listing visible while refreshing or typing a new query. */
  retainPreviousResults?: boolean
  /** Bump to force a fresh directory listing even when query and scope stay unchanged. */
  refreshNonce?: number
}): RuntimeFileListState {
  // Why: folder workspaces live in the known-worktree catalog, not worktreesByRepo.
  const worktree = useFileListWorktree(worktreeId)
  const worktreePath = workspaceFileRoot(worktree)
  const repoWorktrees = useWorktreesForRepo(worktree?.repoId ?? null)
  const [listing, setListing] = useState(NO_LISTING)
  const [loadingRequest, setLoadingRequest] = useState({ requestKey: '', loading: false })
  const [loadError, setLoadError] = useState<string | null>(null)
  const [cappedLocalListing, setCappedLocalListing] = useState<CappedLocalListing | null>(null)
  const [listedOperationOwner, setListedOperationOwner] = useState<FileExplorerOperationOwner>({
    kind: 'unresolved'
  })
  const consumedRefreshNonceRef = useRef(refreshNonce)

  const target = useMemo(
    () => getRuntimeFileListTarget(worktreeId, worktreePath, repoWorktrees),
    [repoWorktrees, worktreeId, worktreePath]
  )
  const excludeRequest = useKeyedExcludeRequest(target.excludeRequest)

  const operationOwner = useFileListOperationOwner(worktreeId)
  const operationOwnerKey = JSON.stringify(operationOwner)
  const operationOwnerRef = useRef(operationOwner)
  operationOwnerRef.current = operationOwner
  const operationRoute = getFileExplorerOperationRoute(operationOwner)
  const operationRouteAvailable = operationRoute !== null
  const connectionId = operationRoute?.connectionId
  const runtimeEnvironmentId =
    operationOwner.kind === 'runtime' ? operationOwner.environmentId : null
  const activeTargetStatus = useAppStoreKey('sshConnectionStates', (sshConnectionStates) =>
    connectionId ? sshConnectionStates.get(connectionId)?.status : undefined
  )
  const connectionPending =
    activeTargetStatus === 'connecting' ||
    activeTargetStatus === 'deploying-relay' ||
    activeTargetStatus === 'reconnecting'
  const usesRuntimePathSearch =
    (runtimeEnvironmentId !== null || connectionId !== undefined) && query !== undefined
  const remoteQuery = usesRuntimePathSearch ? query.trim() : ''
  const remoteQueryTooLarge = usesRuntimePathSearch && isQuickOpenRemoteQueryTooLarge(remoteQuery)
  const includeIgnored = useAppStoreKey(
    'settings',
    (settings) => settings?.showGitIgnoredFiles ?? true
  )
  const followSymlinks = useAppStoreKey(
    'settings',
    (settings) => settings?.followSymlinkedDirectories ?? false
  )
  const recentKey = JSON.stringify(recentPaths ?? [])
  const listingKey = `${worktreePath ?? ''}\n${operationOwnerKey}\n${excludeRequest.key}\n${includeIgnored}\n${followSymlinks}\n${activeTargetStatus ?? ''}\n${refreshNonce}`
  // Why: a capped listing can omit matches, so only then pay for a host scan per query.
  const hostNameFilter =
    hostFilterWhenCapped &&
    runtimeEnvironmentId === null &&
    connectionId === undefined &&
    cappedLocalListing?.key === listingKey &&
    !cappedLocalListing.hostFilterFailed
      ? splitFileNameFilterTokens(query ?? '').join(' ')
      : ''
  const eligibilityKey = `${listingKey}\n${recentKey}`
  const eligibleRecentCache = useQuickOpenRecentCache(enabled, eligibilityKey)
  const requestKey = `${listingKey}\n${recentKey}${usesRuntimePathSearch ? `\n${remoteQuery}` : ''}${hostNameFilter ? `\nname-filter\n${hostNameFilter}` : ''}`
  const cachedListing =
    target.canList && operationRouteAvailable ? getCachedQuickOpenListing(listingKey) : null
  const canRetainForKey =
    retainPreviousResults && !(usesRuntimePathSearch && remoteQueryTooLarge) && loadError === null
  const { currentListing, hasRetainedListing } = resolveQuickOpenListing({
    cachedListing,
    listing,
    listingKey,
    requestKey,
    canRetainForKey,
    useCachedListing:
      !retainPreviousResults && !usesRuntimePathSearch && !hostNameFilter && loadError === null
  })
  const startsRequest =
    enabled &&
    target.canList &&
    operationRouteAvailable &&
    !(usesRuntimePathSearch && remoteQueryTooLarge)
  // In the same render/effect gap, report upcoming-request loading instead of a false no-results state.
  const rawLoading =
    loadingRequest.requestKey === requestKey ? loadingRequest.loading : startsRequest
  const loading = hasRetainedListing ? false : rawLoading

  useEffect(() => {
    if (!enabled) {
      setCappedLocalListing(null)
      setLoadingRequest({ requestKey, loading: false })
      setListedOperationOwner({ kind: 'unresolved' })
      return
    }

    if (!target.canList || !worktreeId || !worktreePath || !operationRouteAvailable) {
      setListing(NO_LISTING)
      setListedOperationOwner({ kind: 'unresolved' })
      setLoadError(!operationRouteAvailable ? getFileExplorerOwnerUnresolvedMessage() : null)
      setLoadingRequest({ requestKey, loading: false })
      return
    }

    let cancelled = false
    setLoadError(null)

    if (usesRuntimePathSearch && remoteQueryTooLarge) {
      setListing(NO_LISTING)
      setLoadingRequest({ requestKey, loading: false })
      setListedOperationOwner(operationOwnerRef.current)
      return
    }

    setLoadingRequest({ requestKey, loading: true })

    const excludePaths = excludeRequest.paths.length > 0 ? excludeRequest.paths : undefined
    const requestToken = createBrowserUuid()
    const requestAbortController = new AbortController()
    const requestOperationOwner = operationOwnerRef.current
    const requestContext = {
      target: runtimeTargetForOwnerEnvironment(runtimeEnvironmentId),
      worktreeId,
      worktreePath,
      connectionId
    }
    const isBaseListingRequest =
      (!usesRuntimePathSearch && !hostNameFilter) ||
      (usesRuntimePathSearch && remoteQuery.length === 0)

    const publish = (next: { files: string[]; truncated: boolean; recentError?: string }): void => {
      if (cancelled) {
        return
      }
      setListing({ requestKey, listingKey, ...next })
      setListedOperationOwner(requestOperationOwner)
      if (isBaseListingRequest) {
        setCachedQuickOpenListing(listingKey, {
          files: next.files,
          truncated: next.truncated,
          recentError: next.recentError
        })
      }
    }

    const consumeRefresh = (): boolean => {
      // Why: only the first search that runs after a Refresh click bypasses the legacy cache.
      const refresh = refreshNonce !== consumedRefreshNonceRef.current
      consumedRefreshNonceRef.current = refreshNonce
      return refresh
    }

    void executeQuickOpenListingRequest({
      context: requestContext,
      worktreePath,
      runtimeEnvironmentId,
      connectionId,
      usesRuntimePathSearch,
      remoteQuery,
      hostNameFilter,
      includeIgnored,
      followSymlinks,
      excludePaths,
      requestToken,
      consumeRefresh,
      signal: requestAbortController.signal
    })
      .then((result) => {
        if (cancelled) {
          return
        }
        publish(result)
        setLoadingRequest({ requestKey, loading: false })
        if (!usesRuntimePathSearch && !hostNameFilter) {
          setCappedLocalListing((current) =>
            nextCappedLocalListing(current, listingKey, result.truncated)
          )
        }
        return mergeQuickOpenRecentCandidates({
          result,
          completeInventory:
            !result.truncated &&
            !hostNameFilter &&
            (!usesRuntimePathSearch || remoteQuery.length === 0),
          candidatePaths: JSON.parse(recentKey),
          cache: eligibleRecentCache,
          key: eligibilityKey,
          context: requestContext,
          options: {
            rootPath: worktreePath,
            includeIgnored,
            ...(includeIgnored === false ? { allowLegacyIncludeIgnored: true } : {}),
            followSymlinks,
            excludePaths
          },
          cancelled: () => cancelled
        }).then((merged) => {
          if (merged) {
            publish(merged)
          }
        })
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadingRequest({ requestKey, loading: false })
        }
        if (!cancelled && hostNameFilter) {
          // Why: a failed host scan falls back to filtering the capped listing, not an error.
          setCappedLocalListing((current) => current && { ...current, hostFilterFailed: true })
        } else if (!cancelled) {
          setListing(NO_LISTING)
          setLoadError(cleanRuntimeFileListError(error))
        }
      })

    return () => {
      cancelled = true
      requestAbortController.abort()
      // Abort host/relay scans on close/workspace switch; abandoned SSH scans would starve filesystem RPCs past their 30s timeout (#7721).
      clearQuickOpenRecentCache(eligibleRecentCache, true)
      cancelRuntimeFileList(requestContext, requestToken)
    }
  }, [
    enabled,
    eligibleRecentCache,
    recentKey,
    eligibilityKey,
    includeIgnored,
    followSymlinks,
    excludeRequest,
    connectionId,
    operationOwnerKey,
    operationRouteAvailable,
    requestKey,
    hostNameFilter,
    listingKey,
    retainPreviousResults,
    runtimeEnvironmentId,
    target.canList,
    worktreeId,
    worktreePath,
    remoteQuery,
    remoteQueryTooLarge,
    usesRuntimePathSearch,
    refreshNonce
  ])

  return {
    files: currentListing.files,
    loading: loading || connectionPending,
    refreshing: rawLoading || connectionPending,
    loadError,
    truncated: currentListing.truncated,
    recentError: currentListing.recentError,
    operationOwner: listedOperationOwner,
    querySkipped: enabled && usesRuntimePathSearch && remoteQueryTooLarge
  }
}
