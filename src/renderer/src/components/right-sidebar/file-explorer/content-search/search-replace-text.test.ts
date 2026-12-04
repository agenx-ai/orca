import { describe, expect, it } from 'vitest'
import type { SearchMatch } from '../../../../../../shared/file-search/code-search-types'
import {
  findTextSearchMatches,
  replacementForSearchMatch,
  type TextSearchOptions
} from './search-replace-text'

const plain: TextSearchOptions = {
  query: 'foo',
  caseSensitive: false,
  wholeWord: false,
  useRegex: false
}

function row(line: number, column: number, matchLength: number, lineContent: string): SearchMatch {
  return { line, column, matchLength, lineContent }
}

describe('findTextSearchMatches', () => {
  it('reports 1-based line/column per line and ignores CRLF terminators', () => {
    const matches = findTextSearchMatches('a foo\r\nFOO$\r\n', plain)
    expect(matches.map((m) => [m.line, m.column, m.offset])).toEqual([
      [1, 3, 2],
      [2, 1, 7]
    ])
  })

  it('matches whole astral characters', () => {
    const matches = findTextSearchMatches('a😀b', { ...plain, query: '.', useRegex: true })
    expect(matches.map((m) => [m.column, m.length])).toEqual([
      [1, 1],
      [2, 2],
      [4, 1]
    ])
  })

  it('returns nothing for an invalid regex', () => {
    expect(findTextSearchMatches('a(b', { ...plain, query: '(', useRegex: true })).toEqual([])
  })
})

describe('replacementForSearchMatch', () => {
  const replace = { text: '<$1>', preserveCase: false }
  const options = { ...plain, query: 'f(o+)', useRegex: true }

  it('previews the replacement at the row range, null when the range does not match there', () => {
    expect(replacementForSearchMatch(row(1, 7, 4, 'a foo fooo'), options, replace)).toBe('<ooo>')
    expect(replacementForSearchMatch(row(1, 2, 3, 'a foo fooo'), options, replace)).toBeNull()
  })

  it('previews a literal replacement from the row text', () => {
    expect(
      replacementForSearchMatch(row(1, 1, 3, 'Foo'), plain, { text: 'bar', preserveCase: true })
    ).toBe('Bar')
  })
})
