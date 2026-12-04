import type React from 'react'
import { useCallback, useEffect, useRef } from 'react'
import { useAppStore } from '@/store/index'
import type {
  FileSearchActiveRow,
  FileSearchWorktreeState
} from '@/store/slices/editor/types/file-search-worktree-state'
import type { FileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import type {
  SearchFileResult,
  SearchMatch
} from '../../../../../../shared/file-search/code-search-types'
import { isSearchRowActive, searchRowActive, type SearchRow } from './search-rows'
import { cancelRevealFrame, openMatchResult } from './search-match-open'
import type { FileSearchReplaceModel } from './use-file-search-replace'

/** Opening a result (or its replace preview), and moving keyboard focus into the results list. */
export function useFileSearchResultOpen({
  resultsAreCurrent,
  resultOwner,
  rows,
  activeRow,
  replace,
  resultsScrollRef,
  updateActiveSearchState
}: {
  resultsAreCurrent: boolean
  resultOwner: FileSearchResultOwner | null
  rows: SearchRow[]
  activeRow: FileSearchActiveRow | null
  replace: FileSearchReplaceModel
  resultsScrollRef: React.RefObject<HTMLDivElement | null>
  updateActiveSearchState: (updates: Partial<FileSearchWorktreeState>) => void
}): {
  onMatchClick: (fileResult: SearchFileResult, match: SearchMatch) => void
  onSelectRow: (row: SearchRow) => void
  focusResults: () => boolean
} {
  const openFile = useAppStore((s) => s.openFile)
  const setPendingEditorReveal = useAppStore((s) => s.setPendingEditorReveal)
  const revealRafRef = useRef<number | null>(null)
  const revealInnerRafRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      cancelRevealFrame(revealRafRef)
      cancelRevealFrame(revealInnerRafRef)
    }
  }, [])

  const onMatchClick = useCallback(
    (fileResult: SearchFileResult, match: SearchMatch) => {
      if (!resultsAreCurrent) {
        return
      }
      updateActiveSearchState({
        activeRow: { filePath: fileResult.filePath, matchIndex: fileResult.matches.indexOf(match) }
      })
      if (replace.previewOnOpen) {
        replace.openPreview(fileResult, match)
        return
      }
      openMatchResult({
        resultOwner,
        fileResult,
        match,
        openFile,
        setPendingEditorReveal,
        revealRafRef,
        revealInnerRafRef
      })
    },
    [
      resultOwner,
      openFile,
      setPendingEditorReveal,
      resultsAreCurrent,
      replace,
      updateActiveSearchState
    ]
  )

  const onSelectRow = useCallback(
    (row: SearchRow) => updateActiveSearchState({ activeRow: searchRowActive(row) }),
    [updateActiveSearchState]
  )

  const focusResults = useCallback((): boolean => {
    if (rows.length === 0) {
      return false
    }
    if (!rows.some((row) => isSearchRowActive(row, activeRow))) {
      onSelectRow(rows[0])
    }
    resultsScrollRef.current?.focus({ preventScroll: true })
    return true
  }, [activeRow, onSelectRow, resultsScrollRef, rows])

  return { onMatchClick, onSelectRow, focusResults }
}
