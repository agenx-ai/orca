import type { SearchResult } from '../../../../../../shared/file-search/code-search-types'
import type { FileSearchActiveRow } from '@/store/slices/editor/types/file-search-worktree-state'

export type SearchMatchPosition = { fileIndex: number; matchIndex: number }

function edgeMatch(
  results: SearchResult,
  fileIndex: number,
  direction: 1 | -1
): SearchMatchPosition {
  const count = results.files[fileIndex].matches.length
  return { fileIndex, matchIndex: direction === 1 ? 0 : count - 1 }
}

/** The file after (or before) `fileIndex` that has matches, wrapping like VS Code's F4. */
function adjacentFile(results: SearchResult, fileIndex: number, direction: 1 | -1): number | null {
  const total = results.files.length
  for (let step = 1; step <= total; step += 1) {
    const index = (((fileIndex + direction * step) % total) + total) % total
    if (results.files[index].matches.length > 0) {
      return index
    }
  }
  return null
}

/** F4 / Shift+F4 from the selected row; a file row steps into its own first match going forward. */
export function stepSearchMatch(
  results: SearchResult,
  active: FileSearchActiveRow | null,
  direction: 1 | -1
): SearchMatchPosition | null {
  const fileIndex = active ? results.files.findIndex((f) => f.filePath === active.filePath) : -1
  if (fileIndex === -1) {
    const start = adjacentFile(results, direction === 1 ? -1 : 0, direction)
    return start === null ? null : edgeMatch(results, start, direction)
  }
  const matchCount = results.files[fileIndex].matches.length
  const matchIndex = active?.matchIndex ?? null
  if (matchIndex === null && direction === 1 && matchCount > 0) {
    return { fileIndex, matchIndex: 0 }
  }
  const nextMatch = matchIndex === null ? -1 : matchIndex + direction
  if (nextMatch >= 0 && nextMatch < matchCount) {
    return { fileIndex, matchIndex: nextMatch }
  }
  const nextFile = adjacentFile(results, fileIndex, direction)
  return nextFile === null ? null : edgeMatch(results, nextFile, direction)
}
