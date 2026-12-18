import { useCallback, useId, useMemo, type RefObject } from 'react'
import { useAppStoreKey, useAppStoreFields } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { defaultFileSearchState } from '@/store/slices/editor/search/file-search-state'
import type { SearchReplaceRowProps } from '../content-search/SearchReplaceRow'
import { useFileSearchReplace } from '../content-search/use-file-search-replace'
import { useFileSearchEditorHighlights } from '../content-search/use-file-search-editor-highlights'
import { useFileSearchStatePersistence } from '../content-search/use-file-search-state-persistence'
import { useCombinedSearchTextIntent } from './use-combined-search-text-intent'
import { isEligibleTextQuery, useCombinedTextResults } from './use-combined-text-results'
import type { InitialSearchDraft } from './use-search-draft-lifecycle'

const EMPTY_COLLAPSED_FILES = new Set<string>()

export function useCombinedSearchContent({
  activeWorktreeId,
  worktreePath,
  query,
  setQuery,
  inputRef,
  initial
}: {
  activeWorktreeId: string | null
  worktreePath: string | null
  query: string
  setQuery: (query: string) => void
  inputRef: RefObject<HTMLInputElement | null>
  initial: InitialSearchDraft
}) {
  const searchState = useAppStoreKey('fileSearchStateByWorktree', (fileSearchStateByWorktree) =>
    activeWorktreeId ? fileSearchStateByWorktree[activeWorktreeId] : null
  )
  const profileId = useAppStoreKey('activeOrcaProfileId')
  const defaults = useMemo(
    () =>
      defaultFileSearchState(
        activeWorktreeId ? { profileId, worktreeId: activeWorktreeId } : undefined
      ),
    [activeWorktreeId, profileId]
  )
  const {
    caseSensitive,
    wholeWord,
    useRegex,
    includePattern,
    excludePattern,
    replaceOpen,
    replaceText,
    preserveCase
  } = searchState ?? defaults
  useFileSearchStatePersistence(activeWorktreeId, searchState, query)
  const collapsedFiles = searchState?.collapsedFiles ?? EMPTY_COLLAPSED_FILES
  const seedRequestId = searchState?.seedRequestId
  const focusRequestId = searchState?.focusRequestId
  const searchRevision = searchState?.searchRevision

  const updateFileSearchState = appStoreActions.updateFileSearchState
  const updateActiveSearchState = useCallback(
    (updates: Partial<NonNullable<typeof searchState>>) => {
      if (activeWorktreeId) {
        updateFileSearchState(activeWorktreeId, updates)
      }
    },
    [activeWorktreeId, updateFileSearchState]
  )

  const intent = useCombinedSearchTextIntent({
    activeWorktreeId,
    worktreePath,
    query,
    setQuery,
    inputRef,
    seedRequestId,
    focusRequestId,
    clearDraftRequestId: searchState?.clearDraftRequestId,
    initial,
    updateActiveSearchState
  })

  const {
    forcedShortQuery,
    isCurrentOwner,
    pendingQuery,
    rerunAfterOptionWrite,
    textLatch,
    onSearchText
  } = intent

  const textResults = useCombinedTextResults({
    query,
    forcedShortQuery,
    textIntent: textLatch,
    pendingQuery,
    searchState,
    collapsedFiles,
    isCurrentOwner
  })
  const { deferredResults, deferredIsLive, textPending } = textResults
  // A seeded one-character query stays retryable; typed one-character text never offers a scan.
  const canSearchText = isEligibleTextQuery(query, forcedShortQuery)
  const liveTextResult = deferredIsLive ? deferredResults.results : null
  const replaceRegionId = useId()
  const searchOptions = useMemo(
    () => ({ query, caseSensitive, wholeWord, useRegex }),
    [query, caseSensitive, wholeWord, useRegex]
  )
  const batchInputs = useMemo(
    () => ({ ...searchOptions, includePattern, excludePattern }),
    [searchOptions, includePattern, excludePattern]
  )
  const replaceOptions = useMemo(
    () => ({ text: replaceText, preserveCase }),
    [replaceText, preserveCase]
  )
  const replace = useFileSearchReplace({
    replaceOpen,
    loading: textPending,
    inputs: batchInputs,
    results: liveTextResult,
    owner: deferredIsLive ? deferredResults.owner : null,
    resultInputs: deferredIsLive ? deferredResults.inputs : null,
    replace: replaceOptions,
    rerunSearch: rerunAfterOptionWrite
  })
  const explorerVisible = useAppStoreFields(
    ['rightSidebarOpen', 'rightSidebarTab'],
    (s) => s.rightSidebarOpen && s.rightSidebarTab === 'explorer'
  )
  useFileSearchEditorHighlights({
    enabled: explorerVisible && deferredIsLive && !textPending,
    results: liveTextResult,
    owner: deferredResults.owner,
    options: searchOptions
  })

  const replaceRow: SearchReplaceRowProps = {
    open: replaceOpen,
    regionId: replaceRegionId,
    replaceText,
    preserveCase,
    onReplaceTextChange: (value) => updateActiveSearchState({ replaceText: value }),
    onTogglePreserveCase: () => updateActiveSearchState({ preserveCase: !preserveCase })
  }
  const toggleReplace = (): void => {
    updateActiveSearchState({ replaceOpen: !replaceOpen })
    if (!replaceOpen && !textLatch) {
      onSearchText()
    }
  }

  return {
    intent,
    textResults,
    canSearchText,
    liveTextResult,
    options: { caseSensitive, wholeWord, useRegex, includePattern, excludePattern },
    activeRow: searchState?.activeRow,
    searchRevision,
    updateActiveSearchState,
    replace,
    replaceRow,
    toggleReplace
  }
}
