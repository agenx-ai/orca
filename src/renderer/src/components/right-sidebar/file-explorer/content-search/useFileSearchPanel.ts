import type React from 'react'
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef } from 'react'
import { useAppStore } from '@/store/index'
import { useFileSearchScope } from './useFileSearchScope'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import type {
  SearchFileResult,
  SearchMatch,
  SearchResult
} from '../../../../../../shared/file-search/code-search-types'
import type { FileSearchActiveRow } from '@/store/slices/editor/types/file-search-worktree-state'
import { buildSearchRows, type SearchRow } from './search-rows'
import type { SearchQueryRowProps } from './SearchQueryRow'
import type { SearchFiltersProps } from './SearchFilters'
import type { SearchReplaceRowProps } from './SearchReplaceRow'
import { useFileSearchInputProps } from './file-search-input-props'
import { useFileSearchRunner } from './useFileSearchRunner'
import { useSearchFiltersDisclosure } from './use-search-filters-disclosure'
import { useFileSearchStatePersistence } from './use-file-search-state-persistence'
import { useFileSearchQueryKeys } from './use-file-search-query-keys'
import { useFileSearchReplace, type FileSearchReplaceModel } from './use-file-search-replace'
import { useFileSearchEditorHighlights } from './use-file-search-editor-highlights'
import { useFileSearchResultOpen } from './use-file-search-result-open'
import { useFileSearchSeedRequests } from './use-file-search-seed-requests'

const EMPTY_COLLAPSED_FILES = new Set<string>()

export type FileSearchPanelModel = {
  activeWorktreeId: string | null
  queryRowProps: SearchQueryRowProps
  replaceRowProps: SearchReplaceRowProps
  filtersProps: SearchFiltersProps
  resultsProps: {
    results: SearchResult | null
    error?: string | null
    hasCommittedResults: boolean
    query: string
    loading: boolean
    rows: ReturnType<typeof buildSearchRows>
    scrollRef: React.RefObject<HTMLDivElement | null>
    onToggleCollapsedFile: (filePath: string) => void
    onMatchClick: (fileResult: SearchFileResult, match: SearchMatch) => void
    activeRow: FileSearchActiveRow | null
    onSelectRow: (row: SearchRow) => void
    onFocusQuery: () => void
    replace: FileSearchReplaceModel
  }
  focusQueryInput: () => void
}

export function useFileSearchPanel(explorerView: 'files' | 'search'): FileSearchPanelModel {
  const activeWorktree = useActiveWorktree()
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const searchViewVisible = useAppStore(
    (s) => s.rightSidebarOpen && s.rightSidebarTab === 'explorer' && explorerView === 'search'
  )

  const searchState = useAppStore((s) =>
    activeWorktreeId ? s.fileSearchStateByWorktree[activeWorktreeId] : null
  )
  const fileSearchQuery = searchState?.query ?? ''
  const fileSearchCaseSensitive = searchState?.caseSensitive ?? false
  const fileSearchWholeWord = searchState?.wholeWord ?? false
  const fileSearchUseRegex = searchState?.useRegex ?? false
  const fileSearchIncludePattern = searchState?.includePattern ?? ''
  const fileSearchExcludePattern = searchState?.excludePattern ?? ''
  const fileSearchReplaceText = searchState?.replaceText ?? ''
  const fileSearchPreserveCase = searchState?.preserveCase ?? false
  const fileSearchReplaceOpen = searchState?.replaceOpen ?? false
  const fileSearchActiveRow = searchState?.activeRow ?? null
  const fileSearchResults = searchState?.results ?? null
  const fileSearchResultOwner = searchState?.resultOwner ?? null
  const fileSearchLoading = searchState?.loading ?? false
  const fileSearchCollapsedFiles = searchState?.collapsedFiles ?? EMPTY_COLLAPSED_FILES

  const updateFileSearchState = useAppStore((s) => s.updateFileSearchState)
  const toggleFileSearchCollapsedFile = useAppStore((s) => s.toggleFileSearchCollapsedFile)
  const clearFileSearch = useAppStore((s) => s.clearFileSearch)

  const inputRef = useRef<HTMLInputElement>(null)
  const resultsScrollRef = useRef<HTMLDivElement>(null)
  const includeInputRef = useRef<HTMLInputElement>(null)
  const excludeInputRef = useRef<HTMLInputElement>(null)
  const replaceRegionId = useId()
  const filtersDisclosure = useSearchFiltersDisclosure(
    activeWorktreeId,
    fileSearchIncludePattern,
    fileSearchExcludePattern
  )
  useFileSearchStatePersistence(activeWorktreeId, searchState)

  const updateActiveSearchState = useCallback(
    (updates: Partial<NonNullable<typeof searchState>>) => {
      if (!activeWorktreeId) {
        return
      }
      updateFileSearchState(activeWorktreeId, updates)
    },
    [activeWorktreeId, updateFileSearchState]
  )

  const clearActiveSearch = useCallback(() => {
    if (!activeWorktreeId) {
      return
    }
    clearFileSearch(activeWorktreeId)
  }, [activeWorktreeId, clearFileSearch])

  const toggleActiveCollapsedFile = useCallback(
    (filePath: string) => {
      if (!activeWorktreeId) {
        return
      }
      toggleFileSearchCollapsedFile(activeWorktreeId, filePath)
    },
    [activeWorktreeId, toggleFileSearchCollapsedFile]
  )

  const worktreePath = activeWorktree?.path ?? null
  const { executeSearch, cancelPendingSearch } = useFileSearchRunner({
    activeWorktreeId,
    worktreePath,
    updateActiveSearchState
  })

  const focusQueryInput = useCallback(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!worktreePath) {
      cancelPendingSearch()
      updateActiveSearchState({ results: null, resultOwner: null, error: null })
    }
  }, [worktreePath, cancelPendingSearch, updateActiveSearchState])

  const isCurrentOwner = useFileSearchScope({
    activeWorktreeId,
    worktreePath,
    explorerView,
    executeSearch,
    cancelPendingSearch,
    updateActiveSearchState
  })
  const resultsAreCurrent = isCurrentOwner(fileSearchResultOwner)
  const committedSearchResults = useMemo(
    () => ({
      results: resultsAreCurrent ? fileSearchResults : null,
      owner: resultsAreCurrent ? fileSearchResultOwner : null,
      inputs: resultsAreCurrent ? (searchState?.resultInputs ?? null) : null
    }),
    [fileSearchResultOwner, fileSearchResults, resultsAreCurrent, searchState?.resultInputs]
  )
  const deferredSearchResults = useDeferredValue(committedSearchResults)
  const deferredResultsAreCurrent = isCurrentOwner(deferredSearchResults.owner)
  const searchRows = useMemo(
    () =>
      buildSearchRows(
        deferredResultsAreCurrent && fileSearchQuery.trim() && worktreePath
          ? deferredSearchResults.results
          : null,
        fileSearchCollapsedFiles
      ),
    [
      deferredSearchResults.results,
      fileSearchCollapsedFiles,
      fileSearchQuery,
      worktreePath,
      deferredResultsAreCurrent
    ]
  )

  useFileSearchSeedRequests({
    activeWorktreeId,
    query: fileSearchQuery,
    seedRequestId: searchState?.seedRequestId,
    focusRequestId: searchState?.focusRequestId,
    inputRef,
    executeSearch
  })

  const handleClearSearch = useCallback(() => {
    cancelPendingSearch()
    clearActiveSearch()
  }, [cancelPendingSearch, clearActiveSearch])

  const rerunSearch = useCallback(() => {
    if (!activeWorktreeId) {
      return
    }
    const q = useAppStore.getState().fileSearchStateByWorktree[activeWorktreeId]?.query ?? ''
    if (q.trim()) {
      executeSearch(q)
    }
  }, [executeSearch, activeWorktreeId])

  const setQuery = useCallback(
    (value: string) => {
      updateActiveSearchState({ query: value })
      executeSearch(value)
    },
    [updateActiveSearchState, executeSearch]
  )

  const searchOptions = useMemo(
    () => ({
      query: fileSearchQuery,
      caseSensitive: fileSearchCaseSensitive,
      wholeWord: fileSearchWholeWord,
      useRegex: fileSearchUseRegex
    }),
    [fileSearchQuery, fileSearchCaseSensitive, fileSearchWholeWord, fileSearchUseRegex]
  )
  const replaceOptions = useMemo(
    () => ({ text: fileSearchReplaceText, preserveCase: fileSearchPreserveCase }),
    [fileSearchReplaceText, fileSearchPreserveCase]
  )
  const currentResults = deferredResultsAreCurrent ? deferredSearchResults.results : null
  const currentOwner = deferredResultsAreCurrent ? deferredSearchResults.owner : null
  const replace = useFileSearchReplace({
    replaceOpen: fileSearchReplaceOpen,
    loading: fileSearchLoading,
    inputs: {
      ...searchOptions,
      includePattern: fileSearchIncludePattern,
      excludePattern: fileSearchExcludePattern
    },
    results: currentResults,
    owner: currentOwner,
    resultInputs: deferredResultsAreCurrent ? deferredSearchResults.inputs : null,
    replace: replaceOptions,
    rerunSearch
  })
  useFileSearchEditorHighlights({
    enabled: searchViewVisible,
    results: currentResults,
    owner: currentOwner,
    options: searchOptions
  })

  const resultOpen = useFileSearchResultOpen({
    resultsAreCurrent: deferredResultsAreCurrent,
    resultOwner: deferredSearchResults.owner,
    rows: searchRows,
    activeRow: fileSearchActiveRow,
    replace,
    resultsScrollRef,
    updateActiveSearchState
  })

  const queryKeys = useFileSearchQueryKeys({
    worktreeId: activeWorktreeId,
    query: fileSearchQuery,
    inputRef,
    onClear: handleClearSearch,
    onSubmit: () => executeSearch(fileSearchQuery),
    onHistoryValue: setQuery,
    onFocusResults: resultOpen.focusResults
  })

  return {
    activeWorktreeId,
    ...useFileSearchInputProps({
      inputs: {
        query: fileSearchQuery,
        loading: fileSearchLoading,
        caseSensitive: fileSearchCaseSensitive,
        wholeWord: fileSearchWholeWord,
        useRegex: fileSearchUseRegex,
        includePattern: fileSearchIncludePattern,
        excludePattern: fileSearchExcludePattern,
        replaceText: fileSearchReplaceText,
        preserveCase: fileSearchPreserveCase,
        replaceOpen: fileSearchReplaceOpen
      },
      update: updateActiveSearchState,
      rerunSearch,
      onQueryChange: (value) => {
        queryKeys.resetHistoryCursor()
        setQuery(value)
      },
      onKeyDown: queryKeys.onKeyDown,
      onClearSearch: handleClearSearch,
      inputRef,
      includeInputRef,
      excludeInputRef,
      replaceRegionId,
      filtersDisclosure
    }),
    resultsProps: {
      results: currentResults,
      error: resultsAreCurrent ? searchState?.error : null,
      hasCommittedResults: resultsAreCurrent && fileSearchResults !== null,
      query: fileSearchQuery,
      loading: fileSearchLoading,
      rows: searchRows,
      scrollRef: resultsScrollRef,
      onToggleCollapsedFile: toggleActiveCollapsedFile,
      onMatchClick: resultOpen.onMatchClick,
      activeRow: fileSearchActiveRow,
      onSelectRow: resultOpen.onSelectRow,
      onFocusQuery: focusQueryInput,
      replace
    },
    focusQueryInput
  }
}
