import type React from 'react'
import { SearchFilters } from '../content-search/SearchFilters'
import { SearchReplaceRow, type SearchReplaceRowProps } from '../content-search/SearchReplaceRow'
import { SearchQueryRow } from '../content-search/SearchQueryRow'
import { useSearchFiltersDisclosure } from '../content-search/use-search-filters-disclosure'
import type { CombinedSearchFieldState, CombinedSearchFilters } from './combined-search-types'

export function CombinedSearchStrip({
  inputRef,
  field,
  filters,
  worktreeId,
  onClose,
  replaceRow,
  onToggleReplace
}: {
  inputRef: React.RefObject<HTMLInputElement | null>
  field: CombinedSearchFieldState
  filters: CombinedSearchFilters
  worktreeId: string | null
  onClose?: () => void
  replaceRow?: SearchReplaceRowProps
  onToggleReplace?: () => void
}): React.JSX.Element {
  const disclosure = useSearchFiltersDisclosure(
    worktreeId,
    filters.includePattern,
    filters.excludePattern
  )

  return (
    <div
      className="px-2 pt-0.5 pb-1.5"
      data-ignore-file-explorer-keys="true"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          field.onKeyDown(event)
        }
      }}
      onBlur={(event) => {
        const next = event.relatedTarget
        if (!(next instanceof Node && event.currentTarget.contains(next))) {
          field.onLeave()
        }
      }}
    >
      <SearchQueryRow
        {...disclosure.queryRow}
        inputRef={inputRef}
        query={field.query}
        loading={field.loading}
        caseSensitive={field.caseSensitive}
        wholeWord={field.wholeWord}
        useRegex={field.useRegex}
        activeDescendantId={field.activeDescendantId}
        expanded={field.expanded}
        replaceOpen={replaceRow?.open ?? false}
        replaceRegionId={replaceRow?.regionId}
        onToggleReplace={onToggleReplace}
        onQueryChange={(event) => field.onQueryChange(event.currentTarget.value)}
        onKeyDown={field.onKeyDown}
        onClearSearch={field.onClear}
        onCloseSearch={onClose}
        onToggleCaseSensitive={field.onToggleCaseSensitive}
        onToggleWholeWord={field.onToggleWholeWord}
        onToggleRegex={field.onToggleRegex}
      />
      {replaceRow ? <SearchReplaceRow {...replaceRow} /> : null}
      <SearchFilters {...filters} {...disclosure.filters} />
    </div>
  )
}
