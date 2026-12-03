import { describe, expect, it } from 'vitest'
import {
  applyLineChanges,
  resolveHunkIndexWrite,
  revertSelectedRanges,
  selectLineChanges,
  stageSelectedRanges,
  unstageSelectedRanges,
  type LineChange
} from './selected-ranges-content'

const change = (
  originalStartLineNumber: number,
  originalEndLineNumber: number,
  modifiedStartLineNumber: number,
  modifiedEndLineNumber: number
): LineChange => ({
  originalStartLineNumber,
  originalEndLineNumber,
  modifiedStartLineNumber,
  modifiedEndLineNumber
})
const lines = (startLineNumber: number, endLineNumber = startLineNumber) => ({
  startLineNumber,
  endLineNumber
})

// Each case is a Monaco diff of index ↔ worktree, numbered as VS Code's toLineChanges numbers it.
const cases: { name: string; index: string; worktree: string; changes: LineChange[] }[] = [
  {
    name: 'modified line',
    index: 'a\nb\nc\n',
    worktree: 'a\nB\nc\n',
    changes: [change(2, 2, 2, 2)]
  },
  { name: 'inserted line', index: 'a\nc\n', worktree: 'a\nb\nc\n', changes: [change(1, 0, 2, 2)] },
  { name: 'inserted first line', index: 'b\n', worktree: 'a\nb\n', changes: [change(0, 0, 1, 1)] },
  { name: 'deleted line', index: 'a\nb\nc\n', worktree: 'a\nc\n', changes: [change(2, 2, 1, 0)] },
  { name: 'deleted first line', index: 'a\nb\n', worktree: 'b\n', changes: [change(1, 1, 0, 0)] },
  {
    name: 'line added at an end without a newline',
    index: 'a\nb',
    worktree: 'a\nb\nc',
    changes: [change(2, 0, 3, 3)]
  },
  {
    name: 'last line deleted without a newline',
    index: 'a\nb\nc',
    worktree: 'a\nb',
    changes: [change(3, 3, 2, 0)]
  },
  { name: 'final newline added', index: 'a', worktree: 'a\n', changes: [change(1, 0, 2, 2)] },
  { name: 'final newline removed', index: 'a\n', worktree: 'a', changes: [change(2, 2, 1, 0)] },
  {
    name: 'CRLF line',
    index: 'a\r\nb\r\nc\r\n',
    worktree: 'a\r\nB\r\nc\r\n',
    changes: [change(2, 2, 2, 2)]
  },
  {
    name: 'two hunks',
    index: '1\n2\n3\n4\n5\n',
    worktree: '1\nX\n3\n4\nY\n',
    changes: [change(2, 2, 2, 2), change(5, 5, 5, 5)]
  }
]

describe('applyLineChanges', () => {
  it.each(cases)('applying every change of a $name gives the worktree', (c) => {
    expect(applyLineChanges(c.index, c.worktree, c.changes)).toBe(c.worktree)
  })

  it.each(cases)('applying no change of a $name gives the index', (c) => {
    expect(applyLineChanges(c.index, c.worktree, [])).toBe(c.index)
  })

  it('keeps the index line breaks outside the applied lines', () => {
    expect(applyLineChanges('a\nb\nc\n', 'a\r\nB\r\nc\r\n', [change(2, 2, 2, 2)])).toBe(
      'a\nB\r\nc\n'
    )
  })
})

describe('stageSelectedRanges', () => {
  const twoHunks = cases.find((c) => c.name === 'two hunks')!

  it('stages only the hunk under the selection', () => {
    expect(stageSelectedRanges({ ...twoHunks, selections: [lines(5)] })).toBe('1\n2\n3\n4\nY\n')
    expect(stageSelectedRanges({ ...twoHunks, selections: [lines(1, 2)] })).toBe('1\nX\n3\n4\n5\n')
  })

  it('returns null when the selection touches no change', () => {
    expect(stageSelectedRanges({ ...twoHunks, selections: [lines(3, 4)] })).toBeNull()
  })

  it('stages part of a hunk line by line when both sides have as many lines', () => {
    const args = { index: '1\n2\n3\n', worktree: 'A\nB\nC\n', changes: [change(1, 3, 1, 3)] }
    expect(stageSelectedRanges({ ...args, selections: [lines(2)] })).toBe('1\nB\n3\n')
    // Adjacent selections merge into one range.
    expect(stageSelectedRanges({ ...args, selections: [lines(3), lines(2)] })).toBe('1\nB\nC\n')
  })

  it('replaces the whole original side when the sides differ in length', () => {
    const args = { index: '1\n2\n', worktree: 'A\nB\nC\n', changes: [change(1, 2, 1, 3)] }
    expect(stageSelectedRanges({ ...args, selections: [lines(3)] })).toBe('C\n')
  })

  it('stages part of an insertion', () => {
    const args = { index: 'a\n', worktree: 'a\nb\nc\n', changes: [change(1, 0, 2, 3)] }
    expect(stageSelectedRanges({ ...args, selections: [lines(3)] })).toBe('a\nc\n')
  })

  it('stages a deletion from the line above or below it', () => {
    const deleted = cases.find((c) => c.name === 'deleted line')!
    expect(stageSelectedRanges({ ...deleted, selections: [lines(1)] })).toBe('a\nc\n')
    expect(stageSelectedRanges({ ...deleted, selections: [lines(2)] })).toBe('a\nc\n')
    const top = cases.find((c) => c.name === 'deleted first line')!
    expect(stageSelectedRanges({ ...top, selections: [lines(1)] })).toBe('b\n')
    const end = cases.find((c) => c.name === 'last line deleted without a newline')!
    expect(stageSelectedRanges({ ...end, selections: [lines(2)] })).toBe('a\nb')
    expect(stageSelectedRanges({ ...end, selections: [lines(1)] })).toBeNull()
  })

  it('stages a new last line without a final newline', () => {
    const c = cases.find((x) => x.name === 'line added at an end without a newline')!
    expect(stageSelectedRanges({ ...c, selections: [lines(3)] })).toBe('a\nb\nc')
  })
})

describe('selectLineChanges', () => {
  it('takes the first selected range that a change meets', () => {
    expect(selectLineChanges([change(1, 4, 1, 4)], [lines(1), lines(3)], 5)).toEqual([
      change(1, 1, 1, 1)
    ])
  })
})

describe('unstageSelectedRanges', () => {
  const head = 'a\nb\nc\n'
  const index = 'a\nB\nc\nd\n'
  const changes = [change(2, 2, 2, 2), change(3, 0, 4, 4)]

  it('turns the selected index lines back to HEAD', () => {
    expect(unstageSelectedRanges({ head, index, changes, selections: [lines(4)] })).toBe(
      'a\nB\nc\n'
    )
    expect(unstageSelectedRanges({ head, index, changes, selections: [lines(2)] })).toBe(
      'a\nb\nc\nd\n'
    )
    expect(unstageSelectedRanges({ head, index, changes, selections: [lines(1, 4)] })).toBe(head)
  })

  it('restores lines the index deleted', () => {
    expect(
      unstageSelectedRanges({
        head: 'a\nb\nc\n',
        index: 'a\nc\n',
        changes: [change(2, 2, 1, 0)],
        selections: [lines(1)]
      })
    ).toBe('a\nb\nc\n')
  })

  it('returns null when the selection touches no change', () => {
    expect(unstageSelectedRanges({ head, index, changes, selections: [lines(3)] })).toBeNull()
  })
})

describe('revertSelectedRanges', () => {
  const twoHunks = cases.find((c) => c.name === 'two hunks')!

  it('reverts every change the selection touches and keeps the rest', () => {
    expect(revertSelectedRanges({ ...twoHunks, selections: [lines(2)] })).toBe('1\n2\n3\n4\nY\n')
    expect(revertSelectedRanges({ ...twoHunks, selections: [lines(1, 5)] })).toBe(twoHunks.index)
  })

  it('returns null when the selection touches no change', () => {
    expect(revertSelectedRanges({ ...twoHunks, selections: [lines(3)] })).toBeNull()
  })

  it('keeps working changes the diff hides, such as trimmed whitespace', () => {
    // With ignoreTrimWhitespace the diff lists only line 2; line 1's indent change stays.
    const args = { index: '  a\nb\n', worktree: '    a\nB\n', changes: [change(2, 2, 2, 2)] }
    expect(revertSelectedRanges({ ...args, selections: [lines(2)] })).toBe('    a\nb\n')
  })

  it('reverts a CRLF hunk to the index lines', () => {
    const c = cases.find((x) => x.name === 'CRLF line')!
    expect(revertSelectedRanges({ ...c, selections: [lines(2)] })).toBe(c.index)
  })
})

describe('resolveHunkIndexWrite', () => {
  const model = (text: string, bom = false) => ({
    getValueLength: (_eol?: unknown, includeBom?: boolean) =>
      text.length + (bom && includeBom ? 1 : 0)
  })

  it('requests a path unstage and drops BOM only when HEAD is proven to lack the file', () => {
    expect(
      resolveHunkIndexWrite({
        mode: 'staged',
        text: '',
        original: model(''),
        indexSide: model('hello\n', true),
        originalMissing: true
      })
    ).toEqual({ content: '', unstagePath: true })
  })

  it('writes an empty blob instead of resetting when HEAD has a tracked empty file', () => {
    expect(
      resolveHunkIndexWrite({
        mode: 'staged',
        text: '',
        original: model(''),
        indexSide: model('hello\n', true)
      })
    ).toEqual({ content: '', unstagePath: false })
    expect(
      resolveHunkIndexWrite({
        mode: 'staged',
        text: '',
        original: model(''),
        indexSide: model('hello\n'),
        originalMissing: false
      })
    ).toEqual({ content: '', unstagePath: false })
  })

  it('keeps staged renames and empty unstaged writes on the content path', () => {
    expect(
      resolveHunkIndexWrite({
        mode: 'staged',
        text: '',
        original: model(''),
        indexSide: model('hello\n'),
        isRename: true,
        originalMissing: true
      })
    ).toEqual({ content: '', unstagePath: false })
    expect(
      resolveHunkIndexWrite({
        mode: 'unstaged',
        text: '',
        original: model('hello\n'),
        indexSide: model('hello\n')
      })
    ).toEqual({ content: '', unstagePath: false })
    expect(
      resolveHunkIndexWrite({
        mode: 'staged',
        text: 'remaining\n',
        original: model(''),
        indexSide: model('hello\n', true)
      })
    ).toEqual({ content: `${String.fromCharCode(0xfeff)}remaining\n`, unstagePath: false })
  })
})
