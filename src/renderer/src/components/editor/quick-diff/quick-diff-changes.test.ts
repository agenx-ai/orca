import { describe, expect, it } from 'vitest'
import {
  locateQuickDiffChange,
  quickDiffRevertEdit,
  toQuickDiffChanges,
  type QuickDiffChange
} from './quick-diff-changes'

function applyEdit(lines: string[], edit: ReturnType<typeof quickDiffRevertEdit>): string[] {
  const text = lines.join('\n')
  const offset = (line: number, column: number): number =>
    lines.slice(0, line - 1).reduce((sum, entry) => sum + entry.length + 1, 0) + column - 1
  const { range } = edit
  const start = offset(range.startLineNumber, range.startColumn)
  const end = offset(range.endLineNumber, range.endColumn)
  return (text.slice(0, start) + edit.text + text.slice(end)).split('\n')
}

/** One Monaco mapping: [original start, end exclusive, modified start, end exclusive]. */
function change(mapping: [number, number, number, number]): QuickDiffChange {
  const [os, oe, ms, me] = mapping
  return toQuickDiffChanges([
    {
      original: { startLineNumber: os, endLineNumberExclusive: oe },
      modified: { startLineNumber: ms, endLineNumberExclusive: me }
    }
  ])[0]
}

function revert(
  original: string[],
  modified: string[],
  mapping: [number, number, number, number]
): string[] {
  return applyEdit(
    modified,
    quickDiffRevertEdit(change(mapping), original, {
      getLineCount: () => modified.length,
      getLineMaxColumn: (line) => modified[line - 1].length + 1,
      getEOL: () => '\n'
    })
  )
}

describe('quick diff changes', () => {
  it('numbers Monaco mappings the way VS Code line changes do', () => {
    // a b c d -> x a B c: insert x at the top, modify b, delete d at the end.
    expect([change([1, 1, 1, 2]), change([2, 3, 3, 4]), change([4, 5, 5, 5])]).toEqual([
      {
        originalStartLineNumber: 0,
        originalEndLineNumber: 0,
        modifiedStartLineNumber: 1,
        modifiedEndLineNumber: 1
      },
      {
        originalStartLineNumber: 2,
        originalEndLineNumber: 2,
        modifiedStartLineNumber: 3,
        modifiedEndLineNumber: 3
      },
      {
        originalStartLineNumber: 4,
        originalEndLineNumber: 4,
        modifiedStartLineNumber: 4,
        modifiedEndLineNumber: 0
      }
    ])
  })

  it('reverting one change restores only that hunk, at the edges of the file too', () => {
    const original = ['a', 'b', 'c', 'd']
    const modified = ['x', 'a', 'B', 'c']
    expect(revert(original, modified, [1, 1, 1, 2])).toEqual(['a', 'B', 'c'])
    expect(revert(original, modified, [2, 3, 3, 4])).toEqual(['x', 'a', 'b', 'c'])
    expect(revert(original, modified, [4, 5, 5, 5])).toEqual(['x', 'a', 'B', 'c', 'd'])
    expect(revert(original, ['b', 'c', 'd'], [1, 2, 1, 1])).toEqual(original)
    expect(revert(original, ['a', 'b', 'c', 'd', 'e', 'f'], [5, 5, 5, 7])).toEqual(original)
    expect(revert([''], ['new', 'file'], [1, 2, 1, 3])).toEqual([''])
  })

  it('finds the hunk a peek showed after edits moved it, and nothing once it is gone', () => {
    const changes = [change([2, 3, 2, 3]), change([6, 6, 6, 9]), change([10, 11, 13, 13])]
    expect(locateQuickDiffChange(changes, 6, 8)).toBe(1)
    // Only part of it still overlaps the tracked lines.
    expect(locateQuickDiffChange(changes, 7, 7)).toBe(1)
    // A deletion marks the line above it.
    expect(locateQuickDiffChange(changes, 12, 12)).toBe(2)
    expect(locateQuickDiffChange(changes, 4, 5)).toBe(-1)
  })
})
