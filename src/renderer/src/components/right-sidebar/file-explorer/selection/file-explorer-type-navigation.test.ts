import { describe, expect, it } from 'vitest'
import {
  appendFileExplorerTypeNavigationKey,
  findFileExplorerTypeNavigationIndex,
  FILE_EXPLORER_TYPE_NAVIGATION_TIMEOUT_MS
} from './file-explorer-type-navigation'
import { getFileExplorerStickyRowIndexes } from '../panel/file-explorer-sticky-rows'

const labels = ['src', 'Scripts', 'docs', 'package.json', 'pnpm-lock.yaml', 'README.md']

function find(text: string, currentIndex: number | null): number | null {
  return findFileExplorerTypeNavigationIndex({
    text,
    currentIndex,
    count: labels.length,
    getLabel: (index) => labels[index] ?? null
  })
}

describe('file explorer type navigation', () => {
  it('cycles through rows sharing a letter when the same key repeats', () => {
    expect(find('s', null)).toBe(0)
    expect(find('s', 0)).toBe(1)
    expect(find('ss', 1)).toBe(0)
    expect(find('p', 4)).toBe(3)
  })

  it('matches a typed prefix from the current row, case-insensitively', () => {
    expect(find('pn', 3)).toBe(4)
    expect(find('re', 0)).toBe(5)
    expect(find('sc', 1)).toBe(1)
    expect(find('zz', 0)).toBeNull()
  })

  it('starts a new prefix after the typing pause', () => {
    const first = appendFileExplorerTypeNavigationKey(null, 'p', 1000)
    expect(appendFileExplorerTypeNavigationKey(first, 'n', 1500).text).toBe('pn')
    expect(
      appendFileExplorerTypeNavigationKey(
        first,
        'r',
        1001 + FILE_EXPLORER_TYPE_NAVIGATION_TIMEOUT_MS
      ).text
    ).toBe('r')
  })
})

describe('file explorer sticky rows', () => {
  // Rows (height 10): 0 a/, 1 a/b/, 2 a/b/f1, 3 a/b/f2, 4 a/b/f3, 5 a/g, 6 z
  const parents = [null, 0, 1, 1, 1, 0, null]
  const sticky = (scrollOffset: number): number[] =>
    getFileExplorerStickyRowIndexes({
      scrollOffset,
      rowHeight: 10,
      rowIndexAtOffset: (offset) => {
        const index = Math.floor(offset / 10)
        return index < parents.length ? index : null
      },
      rowStart: (index) => index * 10,
      getParentIndex: (index) => parents[index] ?? null
    })

  it('pins the scrolled-past ancestors of the top row', () => {
    expect(sticky(0)).toEqual([])
    // a/b/ sits under the pinned a/ row once a/ starts scrolling off, so it pins as well.
    expect(sticky(5)).toEqual([0, 1])
    expect(sticky(15)).toEqual([0, 1])
  })

  it('releases ancestors whose subtree no longer reaches below the pinned rows', () => {
    expect(sticky(30)).toEqual([0])
    expect(sticky(60)).toEqual([])
  })
})
