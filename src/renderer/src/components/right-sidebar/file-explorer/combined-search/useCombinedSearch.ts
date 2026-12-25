import type React from 'react'
import { useCallback, useMemo, useRef } from 'react'
import {
  COMBINED_SEARCH_LISTBOX_ID,
  createCombinedSearchRows,
  findSelectableCombinedSearchIndex,
  getCombinedSearchOptionId,
  getCombinedSearchRowKey,
  type CombinedSearchRow
} from './combined-search-rows'
import type {
  CombinedSearchFieldState,
  CombinedSearchFilters,
  CombinedSearchResultsState
} from './combined-search-types'
import { useCombinedSearchNavigation } from './use-combined-search-navigation'
import { useCombinedSearchContent } from './use-combined-search-content'
import type { InitialSearchDraft } from './use-search-draft-lifecycle'
import { getCombinedSearchAnnouncement } from './combined-search-announcement'
import { useOpenSearchMatch } from './use-open-search-match'
import type { NameMatch, NameMatchResults } from './name-match-results'
import { appStoreActions } from '@/store/actions'
import type { SearchReplaceRowProps } from '../content-search/SearchReplaceRow'
import { useFileSearchQueryKeys } from '../content-search/use-file-search-query-keys'

// Results computed under the previous options must not stay clickable while the rerun debounces.
const STALE_RESULTS = { results: null, resultOwner: null, resultInputs: null, error: null } as const

/**
 * Drives one query into the name rows (immediate) and, once the user asks for file contents, the
 * text search (debounced), with shared keyboard navigation. Typing a file name never scans contents.
 */
export function useCombinedSearch({
  activeWorktreeId,
  worktreePath,
  query,
  setQuery,
  nameMatches,
  nameQuerySkipped = false,
  namesLoading,
  namesError,
  onOpenName,
  onShowAllNames,
  onDismiss,
  initial
}: {
  activeWorktreeId: string | null
  worktreePath: string | null
  query: string
  setQuery: (query: string) => void
  nameMatches: NameMatchResults | null
  /** The name query was too large to list, so its empty result is not a miss. */
  nameQuerySkipped?: boolean
  namesLoading: boolean
  namesError: string | null
  onOpenName: (match: NameMatch, permanent: boolean) => void
  onShowAllNames: () => void
  onDismiss?: () => void
  initial: InitialSearchDraft
}): {
  clearQuery: () => void
  retireLatch: () => void
  refreshTextSearch: () => void
  inputRef: React.RefObject<HTMLInputElement | null>
  field: CombinedSearchFieldState
  filters: CombinedSearchFilters
  replaceRow: SearchReplaceRowProps
  toggleReplace: () => void
  results: CombinedSearchResultsState
} {
  const inputRef = useRef<HTMLInputElement>(null)
  const includeInputRef = useRef<HTMLInputElement>(null)
  const excludeInputRef = useRef<HTMLInputElement>(null)
  const {
    intent: {
      clearQuery,
      editGeneration,
      handleLeave,
      handleQueryChange,
      isCurrentOwner,
      liveQueryRef,
      onSearchText,
      rerunAfterOptionWrite,
      retireLatch,
      settledGeneration,
      textLatch
    },
    textResults: {
      deferredResults,
      deferredIsLive,
      deferredLagging,
      textQueryActive,
      textRows,
      textError,
      textNotice,
      textPending
    },
    options: { caseSensitive, wholeWord, useRegex, includePattern, excludePattern },
    canSearchText,
    liveTextResult,
    activeRow,
    searchRevision,
    updateActiveSearchState,
    replace,
    replaceRow,
    toggleReplace
  } = useCombinedSearchContent({
    activeWorktreeId,
    worktreePath,
    query,
    setQuery,
    inputRef,
    initial
  })
  const hasQuery = query.trim().length > 0
  const toggleFileSearchCollapsedFile = appStoreActions.toggleFileSearchCollapsedFile
  const history = useFileSearchQueryKeys({
    worktreeId: activeWorktreeId,
    query,
    onHistoryValue: handleQueryChange
  })

  const model = useMemo(
    () =>
      createCombinedSearchRows({
        names: nameMatches,
        nameQuerySkipped,
        textIntent: textQueryActive,
        canSearchText,
        // Gate the deferred payload on the live generation so a cleared or replaced result never lingers a frame.
        textResult: liveTextResult,
        textRows,
        textPending,
        namesError: hasQuery ? namesError : null,
        textError,
        textNotice
      }),
    [
      canSearchText,
      hasQuery,
      liveTextResult,
      nameMatches,
      nameQuerySkipped,
      namesError,
      textError,
      textNotice,
      textPending,
      textQueryActive,
      textRows
    ]
  )

  // Head rows come first and are few, so this stops at the first option without walking text rows.
  const hasOptions = useMemo(() => findSelectableCombinedSearchIndex(model, 0, 1) !== -1, [model])

  const announcement = useMemo(
    () =>
      getCombinedSearchAnnouncement({
        settledGeneration,
        textQueryActive,
        textPending,
        deferredLagging,
        deferredIsLive,
        namesSettled: nameMatches !== null || nameQuerySkipped || namesError !== null,
        model
      }),
    [
      deferredIsLive,
      deferredLagging,
      model,
      nameMatches,
      nameQuerySkipped,
      namesError,
      settledGeneration,
      textPending,
      textQueryActive
    ]
  )

  const openMatch = useOpenSearchMatch({
    resultOwner: deferredResults.owner,
    resultQuery: deferredResults.query,
    liveQueryRef,
    isCurrentOwner
  })

  const { openPreview, previewOnOpen } = replace
  const openRow = useCallback(
    (row: CombinedSearchRow, permanent: boolean) => {
      if (row.type === 'name') {
        onOpenName(row.match, permanent)
      } else if (row.type === 'show-all') {
        onShowAllNames()
      } else if (row.type === 'search-text') {
        onSearchText()
      } else if (row.type === 'file') {
        if (activeWorktreeId) {
          toggleFileSearchCollapsedFile(activeWorktreeId, row.fileResult.filePath)
        }
      } else if (row.type === 'match') {
        updateActiveSearchState({
          activeRow: { filePath: row.fileResult.filePath, matchIndex: row.matchIndex }
        })
        if (previewOnOpen && !permanent) {
          openPreview(row.fileResult, row.match)
        } else {
          openMatch(row.fileResult, row.match)
        }
      }
    },
    [
      activeWorktreeId,
      onOpenName,
      onSearchText,
      onShowAllNames,
      openMatch,
      openPreview,
      previewOnOpen,
      toggleFileSearchCollapsedFile,
      updateActiveSearchState
    ]
  )
  const steppedKey = useMemo(() => {
    if (!activeRow || !liveTextResult) {
      return null
    }
    const row = textRows.find(
      (item) =>
        item.type === 'match' &&
        item.fileResult.filePath === activeRow.filePath &&
        item.matchIndex === activeRow.matchIndex
    )
    return row ? getCombinedSearchRowKey(row) : null
  }, [activeRow, liveTextResult, textRows])
  const { activeIndex, activateRow, handleKeyDown } = useCombinedSearchNavigation({
    query,
    canSearchText,
    editGeneration,
    steppedKey,
    model,
    namesLoading: nameMatches === null && !nameQuerySkipped && !namesError,
    inputRef,
    clearQuery,
    retireLatch,
    onDismiss,
    openRow,
    onSearchText
  })

  const rerunWith = (updates: Parameters<typeof updateActiveSearchState>[0]): void => {
    updateActiveSearchState({ ...updates, ...STALE_RESULTS })
    rerunAfterOptionWrite()
  }
  const refreshTextSearch = useCallback(() => {
    if (!textLatch) {
      return
    }
    updateActiveSearchState(STALE_RESULTS)
    rerunAfterOptionWrite()
  }, [rerunAfterOptionWrite, textLatch, updateActiveSearchState])

  return {
    clearQuery,
    retireLatch,
    refreshTextSearch,
    inputRef,
    field: {
      query,
      loading: hasQuery && (namesLoading || textPending),
      caseSensitive,
      wholeWord,
      useRegex,
      activeDescendantId:
        hasQuery && activeIndex !== -1 ? getCombinedSearchOptionId(activeIndex) : undefined,
      expanded: hasQuery && hasOptions,
      onQueryChange: (value) => {
        history.resetHistoryCursor()
        handleQueryChange(value)
      },
      onKeyDown: (event) => {
        history.onKeyDown(event)
        if (!event.defaultPrevented) {
          handleKeyDown(event)
        }
      },
      onClear: clearQuery,
      onLeave: handleLeave,
      onSearchText,
      onToggleCaseSensitive: () => rerunWith({ caseSensitive: !caseSensitive }),
      onToggleWholeWord: () => rerunWith({ wholeWord: !wholeWord }),
      onToggleRegex: () => rerunWith({ useRegex: !useRegex })
    },
    filters: {
      includePattern,
      excludePattern,
      includeInputRef,
      excludeInputRef,
      onIncludeChange: (value: string) => rerunWith({ includePattern: value }),
      onExcludeChange: (value: string) => rerunWith({ excludePattern: value })
    },
    replaceRow,
    toggleReplace,
    results: {
      replace,
      model,
      activeIndex,
      listboxId: hasOptions ? COMBINED_SEARCH_LISTBOX_ID : undefined,
      onActivateRow: activateRow,
      announcement,
      announcementRevision: searchRevision,
      announcementWorktreeId: activeWorktreeId
    }
  }
}
