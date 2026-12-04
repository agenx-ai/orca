import { describe, expect, it } from 'vitest'
import {
  applyBlameContentChange,
  rememberBlameLines,
  shiftBlameLines,
  type BlameContentChange
} from './blame-line-edits'
import { UNCOMMITTED_LINE, type BlameBufferMapping } from './blame-line-mapping'

const HEAD = ['a', 'b', 'b', 'c']

/** A buffer that applies one edit as Monaco does and reports it as a content change. */
function createBuffer() {
  let lines = [...HEAD]
  let version = 1
  const model = {
    getAlternativeVersionId: () => version,
    getLineContent: (lineNumber: number) => lines[lineNumber - 1],
    getLineCount: () => lines.length
  }
  const edit = (
    [startLine, startColumn, endLine, endColumn]: [number, number, number, number],
    text: string,
    flags: Partial<BlameContentChange> = {}
  ): BlameContentChange => {
    const prefix = lines[startLine - 1].slice(0, startColumn - 1)
    const suffix = lines[endLine - 1].slice(endColumn - 1)
    lines = [
      ...lines.slice(0, startLine - 1),
      ...`${prefix}${text}${suffix}`.split('\n'),
      ...lines.slice(endLine)
    ]
    version = flags.isUndoing ? version - 1 : version + 1
    return {
      changes: [
        { range: { startLineNumber: startLine, startColumn, endLineNumber: endLine }, text }
      ],
      isUndoing: false,
      isRedoing: false,
      isFlush: false,
      ...flags
    }
  }
  return { model, edit, lines: () => lines }
}

function shift(
  buffer: ReturnType<typeof createBuffer>,
  mapping: number[],
  change: BlameContentChange
) {
  return Array.from(
    shiftBlameLines(Int32Array.from(mapping), change.changes, HEAD, buffer.model.getLineContent)
  )
}

const U = UNCOMMITTED_LINE

describe('shiftBlameLines', () => {
  it('keeps the old line when a copy of it is inserted above it', () => {
    const buffer = createBuffer()
    const change = buffer.edit([2, 1, 2, 1], 'b\n')
    expect(buffer.lines()).toEqual(['a', 'b', 'b', 'b', 'c'])
    expect(shift(buffer, [0, 1, 2, 3], change)).toEqual([0, U, 1, 2, 3])
  })

  it('marks only the new line when a line break is typed at a line end', () => {
    const buffer = createBuffer()
    const change = buffer.edit([1, 2, 1, 2], '\n')
    expect(shift(buffer, [0, 1, 2, 3], change)).toEqual([0, U, 1, 2, 3])
  })

  it('drops a deleted line and keeps the lines after it', () => {
    const buffer = createBuffer()
    const change = buffer.edit([2, 1, 3, 1], '')
    expect(buffer.lines()).toEqual(['a', 'b', 'c'])
    expect(shift(buffer, [0, 1, 2, 3], change)).toEqual([0, 2, 3])
  })

  it('keeps the old line on the last line when lines are pasted at column 1', () => {
    const buffer = createBuffer()
    const pasted = shift(buffer, [0, 1, 2, 3], buffer.edit([2, 1, 2, 1], 'b\nx'))
    expect(buffer.lines()).toEqual(['a', 'b', 'xb', 'b', 'c'])
    expect(pasted[1]).toBe(U)
    expect(pasted[2]).toBeLessThan(U)
    expect(pasted.slice(3)).toEqual([2, 3])
    expect(shift(buffer, pasted, buffer.edit([3, 1, 3, 2], ''))).toEqual([0, U, 1, 2, 3])
  })

  it('restores a line typed back to its committed text', () => {
    const buffer = createBuffer()
    const typed = shift(buffer, [0, 1, 2, 3], buffer.edit([2, 2, 2, 2], 'x'))
    expect(typed[1]).toBeLessThan(U)
    expect(shift(buffer, typed, buffer.edit([2, 2, 2, 3], ''))).toEqual([0, 1, 2, 3])
  })
})

describe('applyBlameContentChange', () => {
  it('returns to the remembered version on undo and infers again after a replacement', () => {
    const buffer = createBuffer()
    const history = new Map<number, Int32Array>()
    const initial: BlameBufferMapping = { versionId: 1, lines: Int32Array.from([0, 1, 2, 3]) }
    rememberBlameLines(history, initial)
    const deleted = applyBlameContentChange(
      initial,
      buffer.edit([2, 1, 3, 1], ''),
      buffer.model,
      HEAD,
      history
    )
    expect(Array.from(deleted?.lines ?? [])).toEqual([0, 2, 3])
    rememberBlameLines(history, deleted)
    const undone = applyBlameContentChange(
      deleted,
      buffer.edit([2, 1, 2, 1], 'b\n', { isUndoing: true }),
      buffer.model,
      HEAD,
      history
    )
    expect(Array.from(undone?.lines ?? [])).toEqual([0, 1, 2, 3])
    const flushed = applyBlameContentChange(
      undone,
      buffer.edit([1, 1, 1, 1], 'z', { isFlush: true }),
      buffer.model,
      HEAD,
      history
    )
    expect(flushed).toBeNull()
  })

  it('infers again when one edit replaces the whole text, as an outside reload does', () => {
    const buffer = createBuffer()
    const history = new Map<number, Int32Array>()
    const initial: BlameBufferMapping = { versionId: 1, lines: Int32Array.from([0, 1, 2, 3]) }
    const reloaded = applyBlameContentChange(
      initial,
      buffer.edit([1, 1, 4, 2], 'a\nb\nb\nc'),
      buffer.model,
      HEAD,
      history
    )
    expect(buffer.lines()).toEqual(HEAD)
    expect(reloaded).toBeNull()
  })

  it('still shifts a one-change edit at 1:1 that keeps text after it', () => {
    const buffer = createBuffer()
    const history = new Map<number, Int32Array>()
    const initial: BlameBufferMapping = { versionId: 1, lines: Int32Array.from([0, 1, 2, 3]) }
    const typed = applyBlameContentChange(
      initial,
      buffer.edit([1, 1, 1, 1], 'z\n'),
      buffer.model,
      HEAD,
      history
    )
    expect(Array.from(typed?.lines ?? [])).toEqual([U, 0, 1, 2, 3])
  })
})
