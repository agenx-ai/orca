import { describe, expect, it } from 'vitest'
import type { SearchFileResult } from '../../../../../../shared/file-search/code-search-types'
import { searchFileResultFromText } from './search-dirty-buffer-results'

const options = { query: 'foo', caseSensitive: false, wholeWord: false, useRegex: false }
const diskResult: SearchFileResult = {
  filePath: '/r/a.ts',
  relativePath: 'a.ts',
  matches: [{ line: 1, column: 1, matchLength: 3, lineContent: 'foo' }],
  matchCount: 1
}

describe('searchFileResultFromText', () => {
  it('lists the unsaved buffer’s matches in buffer coordinates', () => {
    const next = searchFileResultFromText(diskResult, 'bar\r\nx foo foo\r\n', options)
    expect(next?.matches).toEqual([
      { line: 2, column: 3, matchLength: 3, lineContent: 'x foo foo' },
      { line: 2, column: 7, matchLength: 3, lineContent: 'x foo foo' }
    ])
    expect(next?.matchCount).toBe(2)
  })

  it('keeps disk results when the pattern is not a valid JS regex', () => {
    expect(
      searchFileResultFromText(diskResult, 'foo', { ...options, query: '(', useRegex: true })
    ).toBeNull()
  })
})
