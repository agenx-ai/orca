import type React from 'react'
import type { FileSearchWorktreeState } from '@/store/slices/editor/types/file-search-worktree-state'
import type { SearchQueryRowProps } from './SearchQueryRow'
import type { SearchFiltersProps } from './SearchFilters'
import type { SearchReplaceRowProps } from './SearchReplaceRow'
import type { useSearchFiltersDisclosure } from './use-search-filters-disclosure'

type SearchInputs = Pick<
  FileSearchWorktreeState,
  | 'query'
  | 'loading'
  | 'caseSensitive'
  | 'wholeWord'
  | 'useRegex'
  | 'includePattern'
  | 'excludePattern'
  | 'replaceText'
  | 'preserveCase'
  | 'replaceOpen'
>

/** Props of the query, replace and include/exclude fields; option changes re-run the search. */
export function useFileSearchInputProps(args: {
  inputs: SearchInputs
  update: (updates: Partial<FileSearchWorktreeState>) => void
  rerunSearch: () => void
  onQueryChange: (value: string) => void
  onKeyDown: (e: React.KeyboardEvent) => void
  onClearSearch: () => void
  inputRef: React.Ref<HTMLInputElement>
  includeInputRef: React.RefObject<HTMLInputElement | null>
  excludeInputRef: React.RefObject<HTMLInputElement | null>
  replaceRegionId: string
  filtersDisclosure: ReturnType<typeof useSearchFiltersDisclosure>
}): {
  queryRowProps: SearchQueryRowProps
  replaceRowProps: SearchReplaceRowProps
  filtersProps: SearchFiltersProps
} {
  const { inputs, update, rerunSearch, replaceRegionId, filtersDisclosure } = args
  const updateAndRerun = (updates: Partial<FileSearchWorktreeState>): void => {
    update(updates)
    rerunSearch()
  }
  return {
    queryRowProps: {
      inputRef: args.inputRef,
      query: inputs.query,
      loading: inputs.loading,
      caseSensitive: inputs.caseSensitive,
      wholeWord: inputs.wholeWord,
      useRegex: inputs.useRegex,
      replaceOpen: inputs.replaceOpen,
      replaceRegionId,
      onToggleReplace: () => update({ replaceOpen: !inputs.replaceOpen }),
      onQueryChange: (e) => args.onQueryChange(e.target.value),
      onKeyDown: args.onKeyDown,
      onClearSearch: args.onClearSearch,
      onToggleCaseSensitive: () => updateAndRerun({ caseSensitive: !inputs.caseSensitive }),
      onToggleWholeWord: () => updateAndRerun({ wholeWord: !inputs.wholeWord }),
      onToggleRegex: () => updateAndRerun({ useRegex: !inputs.useRegex }),
      ...filtersDisclosure.queryRow
    },
    replaceRowProps: {
      open: inputs.replaceOpen,
      regionId: replaceRegionId,
      replaceText: inputs.replaceText,
      preserveCase: inputs.preserveCase,
      onReplaceTextChange: (value) => update({ replaceText: value }),
      onTogglePreserveCase: () => update({ preserveCase: !inputs.preserveCase })
    },
    filtersProps: {
      ...filtersDisclosure.filters,
      includePattern: inputs.includePattern,
      excludePattern: inputs.excludePattern,
      includeInputRef: args.includeInputRef,
      excludeInputRef: args.excludeInputRef,
      onIncludeChange: (value) => updateAndRerun({ includePattern: value }),
      onExcludeChange: (value) => updateAndRerun({ excludePattern: value })
    }
  }
}
