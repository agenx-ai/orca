import type {
  SearchFileResult,
  SearchResult
} from '../../../../../../shared/file-search/code-search-types'
import type { SearchAccumulator } from '../../../../../../shared/file-search/text-search'
import { pushSearchMatch } from '../../../../../../shared/file-search/text-search-match-accumulator'
import { normalizeSearchResult } from '../../../../../../shared/file-search/search-match-count'
import { useAppStore } from '@/store/index'
import type { FileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import {
  buildTextSearchRegExp,
  findTextSearchMatches,
  type TextSearchOptions
} from './search-replace-text'
import { dirtySearchBuffer } from './search-replace-target'

/** A file's results recomputed from unsaved text, with ripgrep's line clamping; null when the pattern is not valid JS. */
export function searchFileResultFromText(
  fileResult: SearchFileResult,
  text: string,
  options: TextSearchOptions
): SearchFileResult | null {
  if (!buildTextSearchRegExp(options)) {
    return null
  }
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text
  const found = findTextSearchMatches(body, options)
  const next: SearchFileResult = { ...fileResult, matches: [], matchCount: 0 }
  const accumulator: SearchAccumulator = { fileMap: new Map(), totalMatches: 0, truncated: false }
  const lines = body.split('\n')
  for (const match of found) {
    pushSearchMatch({
      fileResult: next,
      accumulator,
      lineContent: lines[match.line - 1].replace(/\r$/, ''),
      matchStart: match.column - 1,
      matchLength: match.length,
      lineNumber: match.line,
      maxResults: Number.POSITIVE_INFINITY
    })
  }
  return next
}

function bufferTextOf(owner: FileSearchResultOwner, fileResult: SearchFileResult): string | null {
  try {
    return (
      dirtySearchBuffer({
        owner,
        filePath: fileResult.filePath,
        relativePath: fileResult.relativePath
      })?.content ?? null
    )
  } catch {
    // An unsaved file without editable text keeps its disk results; replacing it is refused.
    return null
  }
}

/**
 * Open files with unsaved changes list the matches in their buffer, not on disk, like VS Code's
 * FileMatch bound to a model; navigation and replace then use buffer coordinates.
 */
export function overlayDirtySearchBuffers(
  results: SearchResult,
  owner: FileSearchResultOwner,
  options: TextSearchOptions
): SearchResult {
  if (!useAppStore.getState().openFiles.some((tab) => tab.isDirty)) {
    return results
  }
  let changed = false
  let totalMatches = results.totalMatches
  const files = results.files.map((fileResult) => {
    const buffer = bufferTextOf(owner, fileResult)
    const next = buffer === null ? null : searchFileResultFromText(fileResult, buffer, options)
    if (!next) {
      return fileResult
    }
    changed = true
    totalMatches += next.matches.length - fileResult.matches.length
    return next
  })
  return changed ? normalizeSearchResult({ ...results, files, totalMatches }) : results
}
