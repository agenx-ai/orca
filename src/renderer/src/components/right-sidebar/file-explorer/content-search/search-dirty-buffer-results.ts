import type {
  SearchFileResult,
  SearchResult
} from '../../../../../../shared/file-search/code-search-types'
import {
  DEFAULT_SEARCH_MAX_RESULTS,
  type SearchAccumulator
} from '../../../../../../shared/file-search/text-search'
import { pushSearchMatch } from '../../../../../../shared/file-search/text-search-match-accumulator'
import { normalizeSearchResult } from '../../../../../../shared/file-search/search-match-count'
import { isCaseInsensitiveRuntimeRoot } from '../../../../../../shared/file-access/cross-platform-path'
import { useAppStore } from '@/store/index'
import { isEditorModelDirty } from '@/components/editor/save/queue/editor-save-disk-precondition'
import type { FileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import {
  buildTextSearchRegExp,
  findTextSearchMatches,
  type TextSearchOptions
} from './search-replace-text'
import {
  dirtySearchBuffer,
  resolveSearchOwnedTab,
  searchResultBufferKeys
} from './search-replace-target'
import { matchesSearchPathFilters } from './search-path-glob-filter'

export type DirtyBufferSearchOptions = TextSearchOptions & {
  includePattern?: string
  excludePattern?: string
  maxResults?: number
}

function lineTextAt(body: string, offset: number): string {
  const start = offset === 0 ? 0 : body.lastIndexOf('\n', offset - 1) + 1
  const newline = body.indexOf('\n', offset)
  const end = newline === -1 ? body.length : newline
  return body.slice(start, end > start && body[end - 1] === '\r' ? end - 1 : end)
}

function searchFileResultWithBudget(
  fileResult: SearchFileResult,
  text: string,
  options: TextSearchOptions,
  budget: number
): { fileResult: SearchFileResult; truncated: boolean } | null {
  if (!buildTextSearchRegExp(options)) {
    return null
  }
  const limit = Number.isFinite(budget) ? Math.max(0, Math.floor(budget)) : Number.POSITIVE_INFINITY
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text
  const found = findTextSearchMatches(body, options, Number.isFinite(limit) ? limit + 1 : undefined)
  const truncated = Number.isFinite(limit) && found.length > limit
  const kept = truncated ? found.slice(0, limit) : found
  const next: SearchFileResult = { ...fileResult, matches: [], matchCount: 0 }
  const accumulator: SearchAccumulator = { fileMap: new Map(), totalMatches: 0, truncated: false }
  for (const match of kept) {
    pushSearchMatch({
      fileResult: next,
      accumulator,
      lineContent: lineTextAt(body, match.offset),
      matchStart: match.column - 1,
      matchLength: match.length,
      lineNumber: match.line,
      maxResults: Number.POSITIVE_INFINITY
    })
  }
  return { fileResult: next, truncated }
}

/** A file's results recomputed from unsaved text, with ripgrep's line clamping; null when the pattern is not valid JS. */
export function searchFileResultFromText(
  fileResult: SearchFileResult,
  text: string,
  options: TextSearchOptions,
  maxMatches: number = DEFAULT_SEARCH_MAX_RESULTS
): SearchFileResult | null {
  return searchFileResultWithBudget(fileResult, text, options, maxMatches)?.fileResult ?? null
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
 * Also searches dirty open files in the workspace that had no hits on disk.
 */
export function overlayDirtySearchBuffers(
  results: SearchResult,
  owner: FileSearchResultOwner,
  options: DirtyBufferSearchOptions
): SearchResult {
  const state = useAppStore.getState()
  if (!state.openFiles.some((tab) => tab.isDirty)) {
    return results
  }
  const maxResults = options.maxResults ?? DEFAULT_SEARCH_MAX_RESULTS
  let changed = false
  let truncated = results.truncated
  let totalMatches = results.files.reduce((sum, file) => sum + file.matches.length, 0)
  const seenKeys = searchResultBufferKeys(state, owner, results.files)
  const files = results.files.map((fileResult) => {
    const buffer = bufferTextOf(owner, fileResult)
    if (buffer === null) {
      return fileResult
    }
    const baseMatches = totalMatches - fileResult.matches.length
    const budget = Math.max(0, maxResults - baseMatches)
    const next = searchFileResultWithBudget(fileResult, buffer, options, budget)
    if (!next) {
      return fileResult
    }
    changed = true
    totalMatches = baseMatches + next.fileResult.matches.length
    if (next.truncated) {
      truncated = true
    }
    return next.fileResult
  })

  if (owner.rootPath) {
    const caseInsensitive = isCaseInsensitiveRuntimeRoot(owner.rootPath)
    for (const tab of state.openFiles) {
      if (totalMatches >= maxResults && truncated) {
        break
      }
      if (!isEditorModelDirty(state, tab)) {
        continue
      }
      const owned = resolveSearchOwnedTab(state, owner, tab)
      if (!owned || seenKeys.has(owned.bufferKey)) {
        continue
      }
      seenKeys.add(owned.bufferKey)
      if (
        !matchesSearchPathFilters(owned.relativePath, {
          includePattern: options.includePattern,
          excludePattern: options.excludePattern,
          caseInsensitive
        })
      ) {
        continue
      }
      const candidate: SearchFileResult = {
        filePath: tab.filePath,
        relativePath: owned.relativePath,
        matches: [],
        matchCount: 0
      }
      const buffer = bufferTextOf(owner, candidate)
      if (buffer === null) {
        continue
      }
      const budget = Math.max(0, maxResults - totalMatches)
      const next = searchFileResultWithBudget(candidate, buffer, options, budget)
      if (!next) {
        continue
      }
      if (next.truncated) {
        truncated = true
        changed = true
      }
      if (next.fileResult.matches.length === 0) {
        continue
      }
      files.push(next.fileResult)
      totalMatches += next.fileResult.matches.length
      changed = true
    }
  }

  return changed ? normalizeSearchResult({ ...results, files, totalMatches, truncated }) : results
}
