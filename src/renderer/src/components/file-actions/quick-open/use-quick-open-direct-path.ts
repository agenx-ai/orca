import { useEffect, useMemo, useState } from 'react'
import {
  isQuickOpenDirectAbsolutePath,
  isQuickOpenHomePath,
  normalizeQuickOpenRelativeDirectPath
} from '../../../../../shared/quick-open/quick-open-query-target'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import {
  statQuickOpenDirectPath,
  type QuickOpenDirectPathStatResult
} from '@/runtime/files/metadata/runtime-file-metadata-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { LocalFileAccess } from '../../../../../shared/file-access/local-file-access'
import { userNamedFileAccess } from '@/lib/files/access/local-file-access'
import {
  getFileExplorerOperationRoute,
  useFileListOperationOwner
} from '@/components/right-sidebar/file-explorer/navigation/file-explorer-operation-owner'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'

const RELATIVE_DIRECT_STAT_DEBOUNCE_MS = 30

export type QuickOpenDirectPathState = {
  /** Normalized workspace-relative path confirmed to exist as a file on disk. */
  relativeMatchPath: string | null
  /** Stat outcome for direct absolute/`~` paths. */
  absoluteStat: QuickOpenDirectPathStatResult | null
  /** Display/target path resolved for an absolute/`~` candidate (preserves literal filename match). */
  absoluteDisplayPath: string | null
  /** True when the unparsed literal absolute query (including `:line`-like suffix) matched a file. */
  matchedLiteralAbsolute: boolean
  /** True while a stat request for the current direct path candidate is still in flight. */
  pending: boolean
}

type DirectStatSnapshot = {
  key: string
  relativeMatchPath: string | null
  absoluteStat: QuickOpenDirectPathStatResult | null
  absoluteDisplayPath: string | null
  matchedLiteralAbsolute: boolean
}

const EMPTY_SNAPSHOT: DirectStatSnapshot = {
  key: '',
  relativeMatchPath: null,
  absoluteStat: null,
  absoluteDisplayPath: null,
  matchedLiteralAbsolute: false
}

const IDLE_DIRECT_PATH_STATE: QuickOpenDirectPathState = {
  relativeMatchPath: null,
  absoluteStat: null,
  absoluteDisplayPath: null,
  matchedLiteralAbsolute: false,
  pending: false
}

const PENDING_DIRECT_PATH_STATE: QuickOpenDirectPathState = {
  relativeMatchPath: null,
  absoluteStat: null,
  absoluteDisplayPath: null,
  matchedLiteralAbsolute: false,
  pending: true
}

export type QuickOpenDisplayItem = { path: string; score: number }

export type QuickOpenDisplayResolution = {
  items: QuickOpenDisplayItem[]
  ranked: QuickOpenDisplayItem[]
  /** True when showing stale results from a previous query while the current query has no matches yet. */
  isShowingRetainedList: boolean
  /** True when the list should render the loading placeholder instead of empty results. */
  showLoading: boolean
}

export function resolveQuickOpenDisplayItems(args: {
  absoluteQuery: boolean
  pathQuery: string
  directPath: Pick<
    QuickOpenDirectPathState,
    'relativeMatchPath' | 'absoluteStat' | 'pending' | 'absoluteDisplayPath'
  >
  rankedRelativeItems: QuickOpenDisplayItem[]
  loading: boolean
  refreshing: boolean
  retainedItems: QuickOpenDisplayItem[]
}): QuickOpenDisplayResolution {
  const { absoluteQuery, pathQuery, directPath, rankedRelativeItems, loading, refreshing } = args
  if (absoluteQuery) {
    if (directPath.pending) {
      return { items: [], ranked: [], isShowingRetainedList: false, showLoading: true }
    }
    const status = directPath.absoluteStat?.status
    if (
      status === 'file' ||
      status === 'unsupported-outside-workspace' ||
      status === 'wsl-distro-not-running'
    ) {
      const targetPath =
        directPath.absoluteDisplayPath ??
        (directPath.absoluteStat?.status === 'file'
          ? directPath.absoluteStat.resolvedPath
          : undefined) ??
        pathQuery
      const items = [{ path: targetPath, score: 0 }]
      return { items, ranked: items, isShowingRetainedList: false, showLoading: false }
    }
    return { items: [], ranked: [], isShowingRetainedList: false, showLoading: false }
  }

  const ranked = directPath.relativeMatchPath
    ? [
        { path: directPath.relativeMatchPath, score: Number.MAX_SAFE_INTEGER },
        ...rankedRelativeItems.filter((item) => item.path !== directPath.relativeMatchPath)
      ]
    : rankedRelativeItems
  const isShowingRetainedList = refreshing && ranked.length === 0 && args.retainedItems.length > 0
  const items = isShowingRetainedList ? args.retainedItems : ranked
  return { items, ranked, isShowingRetainedList, showLoading: loading && items.length === 0 }
}

export async function probeQuickOpenAbsoluteDirectPath(args: {
  context: RuntimeFileOperationArgs
  rawPath: string
  parsedPath: string
  signal?: AbortSignal
  userNamedAccess?: LocalFileAccess
}): Promise<{
  absoluteStat: QuickOpenDirectPathStatResult
  absoluteDisplayPath: string
  matchedLiteralAbsolute: boolean
}> {
  const { context, rawPath, parsedPath, signal, userNamedAccess } = args
  if (rawPath !== parsedPath) {
    const literalResult = await statQuickOpenDirectPath(context, rawPath, {
      signal,
      userNamedAccess
    })
    if (literalResult.status === 'file') {
      return {
        absoluteStat: literalResult,
        absoluteDisplayPath: literalResult.resolvedPath ?? rawPath,
        matchedLiteralAbsolute: true
      }
    }
    if (
      literalResult.status === 'unsupported-outside-workspace' ||
      literalResult.status === 'wsl-distro-not-running'
    ) {
      return {
        absoluteStat: literalResult,
        absoluteDisplayPath: parsedPath,
        matchedLiteralAbsolute: false
      }
    }
  }
  const parsedResult = await statQuickOpenDirectPath(context, parsedPath, {
    signal,
    userNamedAccess
  })
  return {
    absoluteStat: parsedResult,
    absoluteDisplayPath:
      parsedResult.status === 'file' ? (parsedResult.resolvedPath ?? parsedPath) : parsedPath,
    matchedLiteralAbsolute: false
  }
}

export function useQuickOpenDirectPath({
  enabled,
  worktreeId,
  worktreePath,
  rawQuery,
  pathQuery,
  knownFiles
}: {
  enabled: boolean
  worktreeId: string | null
  worktreePath: string | null
  rawQuery?: string
  pathQuery: string
  knownFiles: readonly string[]
}): QuickOpenDirectPathState {
  const operationOwner = useFileListOperationOwner(worktreeId)
  const operationRoute = getFileExplorerOperationRoute(operationOwner)
  const runtimeEnvironmentId =
    operationOwner.kind === 'runtime' ? operationOwner.environmentId : null
  const connectionId = operationRoute?.connectionId

  const trimmed = pathQuery.trim()
  const rawTrimmed = (rawQuery ?? pathQuery).trim()
  const isWslHomePath =
    worktreePath !== null && isWslUncPath(worktreePath) && isQuickOpenHomePath(trimmed)
  const isDirectAbsolute = !isWslHomePath && isQuickOpenDirectAbsolutePath(trimmed)
  const normalizedRelative =
    isDirectAbsolute || isWslHomePath ? null : normalizeQuickOpenRelativeDirectPath(trimmed)
  const exactKnownRelative =
    normalizedRelative !== null && knownFiles.includes(normalizedRelative)
      ? normalizedRelative
      : null
  const candidatePath = isDirectAbsolute
    ? trimmed
    : exactKnownRelative === null
      ? normalizedRelative
      : null
  const literalCandidate = isDirectAbsolute ? rawTrimmed : (candidatePath ?? '')
  const requestKey =
    enabled && worktreeId && worktreePath && operationRoute && candidatePath
      ? `${worktreeId}\n${worktreePath}\n${runtimeEnvironmentId ?? ''}\n${connectionId ?? ''}\n${literalCandidate}\n${candidatePath}`
      : ''

  const [snapshot, setSnapshot] = useState<DirectStatSnapshot>(EMPTY_SNAPSHOT)

  useEffect(() => {
    if (!requestKey || !worktreeId || !worktreePath || !candidatePath) {
      return
    }
    let cancelled = false
    const controller = new AbortController()
    const runStat = (): void => {
      const context = {
        target: runtimeTargetForOwnerEnvironment(runtimeEnvironmentId),
        worktreeId,
        worktreePath,
        connectionId
      }
      if (isDirectAbsolute) {
        void probeQuickOpenAbsoluteDirectPath({
          context,
          rawPath: literalCandidate,
          parsedPath: candidatePath,
          signal: controller.signal,
          userNamedAccess: userNamedFileAccess()
        }).then((probed) => {
          if (cancelled) {
            return
          }
          setSnapshot({
            key: requestKey,
            relativeMatchPath: null,
            absoluteStat: probed.absoluteStat,
            absoluteDisplayPath: probed.absoluteDisplayPath,
            matchedLiteralAbsolute: probed.matchedLiteralAbsolute
          })
        })
        return
      }
      void statQuickOpenDirectPath(context, candidatePath, {
        signal: controller.signal,
        userNamedAccess: userNamedFileAccess()
      }).then((result) => {
        if (cancelled) {
          return
        }
        setSnapshot({
          key: requestKey,
          relativeMatchPath: result.status === 'file' ? candidatePath : null,
          absoluteStat: null,
          absoluteDisplayPath: null,
          matchedLiteralAbsolute: false
        })
      })
    }

    if (isDirectAbsolute) {
      runStat()
      return () => {
        cancelled = true
        controller.abort()
      }
    }

    const timer = window.setTimeout(runStat, RELATIVE_DIRECT_STAT_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [
    requestKey,
    worktreeId,
    worktreePath,
    literalCandidate,
    candidatePath,
    isDirectAbsolute,
    runtimeEnvironmentId,
    connectionId
  ])

  return useMemo<QuickOpenDirectPathState>(() => {
    if (exactKnownRelative !== null) {
      return {
        relativeMatchPath: exactKnownRelative,
        absoluteStat: null,
        absoluteDisplayPath: null,
        matchedLiteralAbsolute: false,
        pending: false
      }
    }
    if (!requestKey) {
      return IDLE_DIRECT_PATH_STATE
    }
    if (snapshot.key !== requestKey) {
      return PENDING_DIRECT_PATH_STATE
    }
    return {
      relativeMatchPath: snapshot.relativeMatchPath,
      absoluteStat: snapshot.absoluteStat,
      absoluteDisplayPath: snapshot.absoluteDisplayPath,
      matchedLiteralAbsolute: snapshot.matchedLiteralAbsolute,
      pending: false
    }
  }, [exactKnownRelative, requestKey, snapshot])
}
