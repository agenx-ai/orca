import {
  isQuickOpenDirectAbsolutePath,
  isQuickOpenHomePath,
  normalizeQuickOpenRelativeDirectPath,
  type QuickOpenQueryTarget
} from '../../../../../shared/quick-open/quick-open-query-target'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import type { LocalFileAccess } from '../../../../../shared/file-access/local-file-access'
import {
  statQuickOpenDirectPath,
  type QuickOpenDirectPathStatResult
} from '@/runtime/files/metadata/runtime-file-metadata-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'

export type RelativeDirectPathProbeResult = {
  relativeMatchPath: string | null
  matchedLiteralRelative: boolean
}

export type QuickOpenDirectPathState = {
  /** Normalized workspace-relative path confirmed to exist as a file on disk. */
  relativeMatchPath: string | null
  /** Stat outcome for direct absolute/`~` paths. */
  absoluteStat: QuickOpenDirectPathStatResult | null
  /** Display/target path resolved for an absolute/`~` candidate (preserves literal filename match). */
  absoluteDisplayPath: string | null
  /** True when the unparsed literal absolute query (including `:line`-like suffix) matched a file. */
  matchedLiteralAbsolute: boolean
  /** True when the unparsed literal workspace-relative query (including `:line`-like suffix) matched a file. */
  matchedLiteralRelative: boolean
  /** True while a stat request for the current direct path candidate is still in flight. */
  pending: boolean
  /** True when a relative `name:N` literal-vs-line probe is still pending for the current query. */
  pendingLiteralRelative: boolean
  /** Resolves the pending relative literal-vs-line probe immediately (skipping debounce or reusing in-flight stat). */
  resolvePendingLiteralRelative: () => Promise<RelativeDirectPathProbeResult>
}

export const IDLE_QUICK_OPEN_DIRECT_PATH_STATE: QuickOpenDirectPathState = {
  relativeMatchPath: null,
  absoluteStat: null,
  absoluteDisplayPath: null,
  matchedLiteralAbsolute: false,
  matchedLiteralRelative: false,
  pending: false,
  pendingLiteralRelative: false,
  resolvePendingLiteralRelative: () =>
    Promise.resolve({ relativeMatchPath: null, matchedLiteralRelative: false })
}

export function computeQuickOpenDirectPathCandidates(args: {
  worktreePath: string | null
  rawQuery?: string
  pathQuery: string
  knownFiles: readonly string[]
}): {
  trimmed: string
  rawTrimmed: string
  isDirectAbsolute: boolean
  normalizedParsedRelative: string | null
  normalizedLiteralRelative: string | null
  hasDistinctLiteralRelative: boolean
  exactKnownParsedRelative: string | null
  immediateRelativePath: string | null
  immediateRelativeMatchedLiteral: boolean
  needsRelativeProbe: boolean
} {
  const trimmed = args.pathQuery.trim()
  const rawTrimmed = (args.rawQuery ?? args.pathQuery).trim()
  const isWslHomePath =
    args.worktreePath !== null && isWslUncPath(args.worktreePath) && isQuickOpenHomePath(trimmed)
  const isDirectAbsolute = !isWslHomePath && isQuickOpenDirectAbsolutePath(trimmed)
  const normalizedParsedRelative =
    isDirectAbsolute || isWslHomePath ? null : normalizeQuickOpenRelativeDirectPath(trimmed)
  const normalizedLiteralRelative =
    isDirectAbsolute || isWslHomePath ? null : normalizeQuickOpenRelativeDirectPath(rawTrimmed)
  const hasDistinctLiteralRelative =
    normalizedLiteralRelative !== null && normalizedLiteralRelative !== normalizedParsedRelative
  const exactKnownLiteralRelative =
    hasDistinctLiteralRelative && args.knownFiles.includes(normalizedLiteralRelative)
      ? normalizedLiteralRelative
      : null
  const exactKnownParsedRelative =
    normalizedParsedRelative !== null && args.knownFiles.includes(normalizedParsedRelative)
      ? normalizedParsedRelative
      : null
  const immediateRelativePath =
    exactKnownLiteralRelative !== null
      ? exactKnownLiteralRelative
      : !hasDistinctLiteralRelative && exactKnownParsedRelative !== null
        ? exactKnownParsedRelative
        : null
  const immediateRelativeMatchedLiteral = exactKnownLiteralRelative !== null
  const needsRelativeProbe =
    !isDirectAbsolute &&
    immediateRelativePath === null &&
    (hasDistinctLiteralRelative || normalizedParsedRelative !== null)
  return {
    trimmed,
    rawTrimmed,
    isDirectAbsolute,
    normalizedParsedRelative,
    normalizedLiteralRelative,
    hasDistinctLiteralRelative,
    exactKnownParsedRelative,
    immediateRelativePath,
    immediateRelativeMatchedLiteral,
    needsRelativeProbe
  }
}

/** Resolves the path and target for Enter submission, awaiting any pending literal-vs-line probe on the default row. */
export async function resolveQuickOpenSubmitTarget(args: {
  itemPath: string
  selectedPath: string
  firstFilteredPath: string | undefined
  absoluteQuery: boolean
  rawQuery: string
  parsedTarget: QuickOpenQueryTarget
  effectiveTarget: QuickOpenQueryTarget
  directPath: Pick<
    QuickOpenDirectPathState,
    'pendingLiteralRelative' | 'resolvePendingLiteralRelative'
  >
}): Promise<{ pathToOpen: string; targetToOpen: QuickOpenQueryTarget }> {
  const isDefaultSelection =
    args.selectedPath === '' || args.selectedPath === args.firstFilteredPath
  if (!args.absoluteQuery && args.directPath.pendingLiteralRelative && isDefaultSelection) {
    const probed = await args.directPath.resolvePendingLiteralRelative()
    if (probed.matchedLiteralRelative && probed.relativeMatchPath) {
      return {
        pathToOpen: probed.relativeMatchPath,
        targetToOpen: resolveQuickOpenEffectiveTarget({
          rawQuery: args.rawQuery,
          parsedTarget: args.parsedTarget,
          directPath: {
            matchedLiteralAbsolute: false,
            matchedLiteralRelative: true,
            relativeMatchPath: probed.relativeMatchPath
          }
        })
      }
    }
  }
  return { pathToOpen: args.itemPath, targetToOpen: args.effectiveTarget }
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

/** Shared target resolution for both ranking and Enter/open: literal file matches suppress `:line` parsing. */
export function resolveQuickOpenEffectiveTarget(args: {
  rawQuery: string
  parsedTarget: QuickOpenQueryTarget
  directPath: Pick<
    QuickOpenDirectPathState,
    'matchedLiteralAbsolute' | 'matchedLiteralRelative' | 'relativeMatchPath'
  >
}): QuickOpenQueryTarget {
  if (args.directPath.matchedLiteralAbsolute) {
    return { pathQuery: args.rawQuery.trim() }
  }
  if (args.directPath.matchedLiteralRelative) {
    return { pathQuery: args.directPath.relativeMatchPath ?? args.rawQuery.trim() }
  }
  return args.parsedTarget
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

/** Probes the literal relative path (with `:line`-like suffix) before falling back to the parsed path. */
export async function probeQuickOpenRelativeDirectPath(args: {
  context: RuntimeFileOperationArgs
  literalPath: string | null
  parsedPath: string | null
  parsedKnownToExist: boolean
  signal?: AbortSignal
  userNamedAccess?: LocalFileAccess
}): Promise<{
  relativeMatchPath: string | null
  matchedLiteralRelative: boolean
}> {
  const { context, literalPath, parsedPath, parsedKnownToExist, signal, userNamedAccess } = args
  if (literalPath !== null && literalPath !== parsedPath) {
    const literalResult = await statQuickOpenDirectPath(context, literalPath, {
      signal,
      userNamedAccess
    })
    if (literalResult.status === 'file') {
      return {
        relativeMatchPath: literalPath,
        matchedLiteralRelative: true
      }
    }
  }
  if (parsedPath === null) {
    return { relativeMatchPath: null, matchedLiteralRelative: false }
  }
  if (parsedKnownToExist) {
    return { relativeMatchPath: parsedPath, matchedLiteralRelative: false }
  }
  const parsedResult = await statQuickOpenDirectPath(context, parsedPath, {
    signal,
    userNamedAccess
  })
  return {
    relativeMatchPath: parsedResult.status === 'file' ? parsedPath : null,
    matchedLiteralRelative: false
  }
}
