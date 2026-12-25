import { describe, expect, it } from 'vitest'
import { filterCommandPaletteItem, normalizeCommandPaletteSearch } from './command-palette-search'

describe('command palette `>` prefix handling', () => {
  it('strips a single leading `>` and following leading spaces', () => {
    expect(normalizeCommandPaletteSearch('')).toBe('')
    expect(normalizeCommandPaletteSearch('>')).toBe('')
    expect(normalizeCommandPaletteSearch('>   ')).toBe('')
    expect(normalizeCommandPaletteSearch('>split')).toBe('split')
    expect(normalizeCommandPaletteSearch('>  split right')).toBe('split right')
    expect(normalizeCommandPaletteSearch('>>')).toBe('>')
    expect(normalizeCommandPaletteSearch('split')).toBe('split')
  })

  it('keeps all commands visible for bare `>` and filters by text after `>`', () => {
    const keywords = ['Split Right', 'Terminal']
    expect(filterCommandPaletteItem('terminal.splitRight', '>', keywords)).toBe(1)
    expect(filterCommandPaletteItem('terminal.splitRight', '>   ', keywords)).toBe(1)
    expect(filterCommandPaletteItem('terminal.splitRight', '>split', keywords)).toBe(
      filterCommandPaletteItem('terminal.splitRight', 'split', keywords)
    )
    expect(filterCommandPaletteItem('terminal.splitRight', '>split', keywords)).toBeGreaterThan(0)
    expect(filterCommandPaletteItem('terminal.splitRight', '>zzzzzz', keywords)).toBe(0)
  })
})
