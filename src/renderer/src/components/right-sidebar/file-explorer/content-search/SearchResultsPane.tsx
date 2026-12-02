import React, { useEffect } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ReplaceAll } from 'lucide-react'
import type {
  SearchFileResult,
  SearchMatch,
  SearchResult
} from '../../../../../../shared/file-search/code-search-types'
import type { FileSearchActiveRow } from '@/store/slices/editor/types/file-search-worktree-state'
import { isSearchRowActive, type SearchRow } from './search-rows'
import { FileResultRow, MatchResultRow, ToggleButton } from './SearchResultItems'
import type { FileSearchReplaceModel } from './use-file-search-replace'
import { SearchReplacePreviewDialog } from './SearchReplacePreviewDialog'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'

const SEARCH_VIRTUAL_OVERSCAN = 12

type SearchResultsPaneProps = {
  results: SearchResult | null
  error?: string | null
  hasCommittedResults: boolean
  query: string
  loading: boolean
  rows: SearchRow[]
  scrollRef: React.RefObject<HTMLDivElement | null>
  onToggleCollapsedFile: (filePath: string) => void
  onMatchClick: (fileResult: SearchFileResult, match: SearchMatch) => void
  activeRow: FileSearchActiveRow | null
  onSelectRow: (row: SearchRow) => void
  /** ↑ from the first row returns to the query. */
  onFocusQuery: () => void
  replace: FileSearchReplaceModel
}

function formatSearchResultSummary(
  matchCount: number,
  fileCount: number,
  t: Translate = translate
): string {
  const results = t('auto.components.right.sidebar.Search.resultCount', '{{count}} results', {
    count: matchCount,
    defaultValue_one: '{{count}} result'
  })
  const files = t('auto.components.right.sidebar.Search.fileCount', '{{count}} files', {
    count: fileCount,
    defaultValue_one: '{{count}} file'
  })
  return t('auto.components.right.sidebar.Search.resultsInFiles', '{{results}} in {{files}}', {
    results,
    files
  })
}

export function SearchResultsPane({
  results,
  hasCommittedResults,
  error,
  query,
  loading,
  rows,
  scrollRef,
  onToggleCollapsedFile,
  onMatchClick,
  activeRow,
  onSelectRow,
  onFocusQuery,
  replace
}: SearchResultsPaneProps): React.JSX.Element {
  const t = useTranslate()
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => {
      const row = rows[index]
      if (!row) {
        return 20
      }
      // File rows include 6px inter-group spacing and need a taller estimate.
      if (row.type === 'file') {
        return 28
      }
      return 20
    },
    // File rows already supply top spacing; pad only the end of the list.
    paddingEnd: 8,
    overscan: SEARCH_VIRTUAL_OVERSCAN,
    getItemKey: (index) => {
      const row = rows[index]
      if (!row) {
        return `missing:${index}`
      }
      if (row.type === 'file') {
        return `file:${row.fileResult.filePath}`
      }
      return `match:${row.fileResult.filePath}:${row.match.line}:${row.match.column}:${row.matchIndex}`
    }
  })
  const activeIndex = rows.findIndex((row) => isSearchRowActive(row, activeRow))
  useEffect(() => {
    if (activeIndex !== -1) {
      virtualizer.scrollToIndex(activeIndex, { align: 'auto' })
    }
  }, [activeIndex, virtualizer])

  const activateRow = (row: SearchRow): void => {
    if (row.type === 'file') {
      onToggleCollapsedFile(row.fileResult.filePath)
    } else {
      onMatchClick(row.fileResult, row.match)
    }
  }
  const handleListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (event.key === 'ArrowUp' && activeIndex <= 0) {
        onFocusQuery()
        return
      }
      const next =
        event.key === 'ArrowDown' ? Math.min(activeIndex + 1, rows.length - 1) : activeIndex - 1
      if (rows[next]) {
        onSelectRow(rows[next])
      }
      // Keep keys on the list so Enter never also clicks a focused row button.
      scrollRef.current?.focus({ preventScroll: true })
      return
    }
    if (event.key === 'Enter' && event.target === event.currentTarget && rows[activeIndex]) {
      event.preventDefault()
      activateRow(rows[activeIndex])
    }
  }

  return (
    <>
      {!error && results && (rows.length > 0 || results.truncated) && (
        <div className="flex items-center gap-1 px-2 py-1 text-2xs text-muted-foreground border-b border-border">
          <span className="min-w-0 flex-1 truncate">
            {formatSearchResultSummary(results.totalMatches, results.files.length, t)}{' '}
            {results.truncated &&
              t('auto.components.right.sidebar.Search.dcc294f28d', '(results truncated)')}
          </span>
          {replace.active && results.files.length > 0 ? (
            <ToggleButton
              title={t('fileSearch.replace.allTitle', 'Replace All')}
              onClick={replace.onReplaceAll}
              disabled={!replace.enabled}
            >
              <ReplaceAll className="size-3.5" />
            </ToggleButton>
          ) : null}
        </div>
      )}

      <div
        ref={scrollRef}
        tabIndex={-1}
        className="flex-1 min-h-0 overflow-y-auto scrollbar-sleek outline-none"
        onKeyDown={handleListKeyDown}
      >
        {error && (
          <div
            role="alert"
            className="p-2 text-xs text-destructive whitespace-pre-wrap break-words"
          >
            {error}
          </div>
        )}
        {!error && rows.length > 0 && (
          <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const row = rows[virtualRow.index]
              if (!row) {
                return null
              }

              return (
                <div
                  key={virtualRow.key}
                  className="absolute left-0 top-0 w-full"
                  style={{ transform: `translateY(${virtualRow.start}px)` }}
                >
                  {row.type === 'file' && (
                    <FileResultRow
                      fileResult={row.fileResult}
                      collapsed={row.collapsed}
                      selected={virtualRow.index === activeIndex}
                      onToggleCollapse={() => {
                        onSelectRow(row)
                        onToggleCollapsedFile(row.fileResult.filePath)
                      }}
                      onReplace={
                        replace.enabled ? () => replace.onReplaceFile(row.fileResult) : undefined
                      }
                    />
                  )}
                  {row.type === 'match' && (
                    <MatchResultRow
                      match={row.match}
                      relativePath={row.fileResult.relativePath}
                      selected={virtualRow.index === activeIndex}
                      replacement={replace.active ? replace.replacementFor(row.match) : null}
                      onClick={() => onMatchClick(row.fileResult, row.match)}
                      onReplace={
                        replace.enabled
                          ? () => replace.onReplaceMatch(row.fileResult, row.match)
                          : undefined
                      }
                    />
                  )}
                </div>
              )
            })}
          </div>
        )}

        {!error && !hasCommittedResults && query && !loading && (
          <div className="flex items-center justify-center h-32 text-muted-foreground text-xs">
            {t('auto.components.right.sidebar.Search.d56d140747', 'Press Enter to search')}
          </div>
        )}

        {!error && hasCommittedResults && results?.totalMatches === 0 && !loading && (
          <div className="px-3 py-6 text-xs text-muted-foreground">
            {t('fileSearch.noResults', 'No results. Try another search or adjust your filters.')}
          </div>
        )}

        {!error && !query && (
          <div className="flex items-center justify-center h-32 text-muted-foreground text-xs">
            {t('auto.components.right.sidebar.Search.1abfb25a66', 'Type to search in files')}
          </div>
        )}
      </div>
      <SearchReplacePreviewDialog {...replace.preview} />
    </>
  )
}
