import { describe, expect, it } from 'vitest'
import type { SearchResult } from '../../../../../../shared/file-search/code-search-types'
import {
  recordSearchHistory,
  stepSearchHistoryBack,
  stepSearchHistoryForward
} from './search-history-navigation'
import { stepSearchMatch } from './search-result-navigation'

describe('search history', () => {
  it('records unique entries, newest last', () => {
    expect(recordSearchHistory(['a', 'b'], 'a')).toEqual(['b', 'a'])
    expect(recordSearchHistory(['a'], '  ')).toEqual(['a'])
  })

  it('adds the unrecorded query before stepping back, then steps forward', () => {
    const back = stepSearchHistoryBack(['a', 'b'], null, 'c')
    expect(back).toEqual({ history: ['a', 'b', 'c'], cursor: 1, value: 'b' })
    const older = stepSearchHistoryBack(back!.history, back!.cursor, back!.value)
    expect(older?.value).toBe('a')
    expect(stepSearchHistoryBack(older!.history, older!.cursor, 'a')).toBeNull()
    expect(stepSearchHistoryForward(older!.history, older!.cursor)?.value).toBe('b')
    expect(stepSearchHistoryForward(['a', 'b', 'c'], 2)).toBeNull()
    expect(stepSearchHistoryForward(['a'], null)).toBeNull()
  })
})

const match = { line: 1, column: 1, matchLength: 1, lineContent: 'x' }
const results: SearchResult = {
  files: [
    { filePath: '/a', relativePath: 'a', matches: [match, match] },
    { filePath: '/b', relativePath: 'b', matches: [] },
    { filePath: '/c', relativePath: 'c', matches: [match] }
  ],
  totalMatches: 3,
  truncated: false
}

describe('stepSearchMatch', () => {
  it('starts at the first or last match without a selection', () => {
    expect(stepSearchMatch(results, null, 1)).toEqual({ fileIndex: 0, matchIndex: 0 })
    expect(stepSearchMatch(results, null, -1)).toEqual({ fileIndex: 2, matchIndex: 0 })
  })

  it('moves within a file, skips files without matches and wraps', () => {
    expect(stepSearchMatch(results, { filePath: '/a', matchIndex: 0 }, 1)).toEqual({
      fileIndex: 0,
      matchIndex: 1
    })
    expect(stepSearchMatch(results, { filePath: '/a', matchIndex: 1 }, 1)).toEqual({
      fileIndex: 2,
      matchIndex: 0
    })
    expect(stepSearchMatch(results, { filePath: '/c', matchIndex: 0 }, 1)).toEqual({
      fileIndex: 0,
      matchIndex: 0
    })
    expect(stepSearchMatch(results, { filePath: '/c', matchIndex: 0 }, -1)).toEqual({
      fileIndex: 0,
      matchIndex: 1
    })
  })

  it('steps from a file row into its first match, or back to the previous file', () => {
    expect(stepSearchMatch(results, { filePath: '/c', matchIndex: null }, 1)).toEqual({
      fileIndex: 2,
      matchIndex: 0
    })
    expect(stepSearchMatch(results, { filePath: '/c', matchIndex: null }, -1)).toEqual({
      fileIndex: 0,
      matchIndex: 1
    })
  })
})
