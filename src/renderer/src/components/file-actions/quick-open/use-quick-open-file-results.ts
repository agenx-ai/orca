import { useEffect, useMemo, useState } from 'react'
import {
  parseQuickOpenQueryTarget,
  isQuickOpenDirectAbsolutePath,
  isQuickOpenHomePath
} from '../../../../../shared/quick-open/quick-open-query-target'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import { rankQuickOpenFilesWithHistory } from './quick-open-history-ranking'
import { useQuickOpenHistory } from '@/lib/files/search/quick-open-file-history'
import { worktreeHostFoldsUnicodeSpellings } from '@/runtime/hosts/platform/worktree-host-folds-unicode-spellings'
import { useRuntimeFileListForWorktree } from '@/components/file-actions/quick-open/quick-open-file-list'
import {
  resolveQuickOpenDisplayItems,
  resolveQuickOpenEffectiveTarget,
  useQuickOpenDirectPath
} from './use-quick-open-direct-path'

function areQuickOpenItemsEqual(
  a: readonly { path: string; score: number }[],
  b: readonly { path: string; score: number }[]
): boolean {
  return (
    a.length === b.length &&
    a.every((item, i) => item.path === b[i].path && item.score === b[i].score)
  )
}

export function useQuickOpenFileResults({
  visible,
  activeWorktreeId,
  worktreePath,
  query,
  deferredQuery,
  isSymbolMode,
  isDeferredSymbolMode
}: {
  visible: boolean
  activeWorktreeId: string | null
  worktreePath: string | null
  query: string
  deferredQuery: string
  isSymbolMode: boolean
  isDeferredSymbolMode: boolean
}) {
  const parsedTarget = useMemo(() => parseQuickOpenQueryTarget(deferredQuery), [deferredQuery])
  const isWslHomeQuery =
    worktreePath !== null &&
    isWslUncPath(worktreePath) &&
    isQuickOpenHomePath(parsedTarget.pathQuery)
  const absoluteQuery = isQuickOpenDirectAbsolutePath(parsedTarget.pathQuery) && !isWslHomeQuery
  const history = useQuickOpenHistory(activeWorktreeId, worktreePath)
  const { files, loading, refreshing, loadError, truncated, recentError } =
    useRuntimeFileListForWorktree({
      enabled: visible && !absoluteQuery && !isSymbolMode && !isDeferredSymbolMode,
      worktreeId: activeWorktreeId,
      query: parsedTarget.pathQuery,
      recentPaths: history,
      retainPreviousResults: true
    })
  const directPath = useQuickOpenDirectPath({
    enabled: visible && !isSymbolMode && !isDeferredSymbolMode,
    worktreeId: activeWorktreeId,
    worktreePath,
    rawQuery: deferredQuery,
    pathQuery: parsedTarget.pathQuery,
    knownFiles: files
  })

  const effectiveTarget = useMemo(
    () =>
      resolveQuickOpenEffectiveTarget({
        rawQuery: deferredQuery,
        parsedTarget,
        directPath
      }),
    [deferredQuery, parsedTarget, directPath]
  )
  const rankedRelativeItems = useMemo(() => {
    if (absoluteQuery || isSymbolMode || isDeferredSymbolMode) {
      return []
    }
    const baseFiles = files.length === 0 && loading && history.length > 0 ? history : files
    return rankQuickOpenFilesWithHistory(effectiveTarget.pathQuery, baseFiles, history, () =>
      worktreeHostFoldsUnicodeSpellings(activeWorktreeId, worktreePath)
    )
  }, [
    absoluteQuery,
    effectiveTarget.pathQuery,
    files,
    loading,
    history,
    activeWorktreeId,
    worktreePath,
    isSymbolMode,
    isDeferredSymbolMode
  ])

  const [retainedItems, setRetainedItems] = useState<{
    worktreeId: string | null
    items: { path: string; score: number }[]
  }>({ worktreeId: null, items: [] })

  const display = useMemo(
    () =>
      resolveQuickOpenDisplayItems({
        absoluteQuery,
        pathQuery: effectiveTarget.pathQuery,
        directPath,
        rankedRelativeItems,
        loading,
        refreshing: refreshing === true,
        retainedItems: retainedItems.worktreeId === activeWorktreeId ? retainedItems.items : []
      }),
    [
      absoluteQuery,
      effectiveTarget.pathQuery,
      directPath,
      rankedRelativeItems,
      loading,
      refreshing,
      retainedItems,
      activeWorktreeId
    ]
  )
  const isQueryStale = query !== deferredQuery
  const isSelectionStale = display.isShowingRetainedList || isQueryStale

  useEffect(() => {
    if (!visible || absoluteQuery || isQueryStale || isSymbolMode) {
      return
    }
    if (display.ranked.length > 0) {
      setRetainedItems((prev) =>
        prev.worktreeId === activeWorktreeId && areQuickOpenItemsEqual(prev.items, display.ranked)
          ? prev
          : { worktreeId: activeWorktreeId, items: display.ranked }
      )
      return
    }
    if (!loading && !refreshing) {
      setRetainedItems((prev) =>
        prev.worktreeId === activeWorktreeId && prev.items.length === 0
          ? prev
          : { worktreeId: activeWorktreeId, items: [] }
      )
    }
  }, [
    visible,
    absoluteQuery,
    isQueryStale,
    activeWorktreeId,
    display.ranked,
    loading,
    refreshing,
    isSymbolMode
  ])

  return {
    parsedTarget,
    effectiveTarget,
    directPath,
    absoluteQuery,
    display,
    isSelectionStale,
    loading,
    loadError,
    truncated,
    recentError
  }
}
