import type { IRange } from 'monaco-editor'

/**
 * VS Code's line change shape (1-based). An insertion has `originalEndLineNumber` 0 and
 * `originalStartLineNumber` set to the line before it; a deletion likewise on the modified side.
 */
export type QuickDiffChange = {
  originalStartLineNumber: number
  originalEndLineNumber: number
  modifiedStartLineNumber: number
  modifiedEndLineNumber: number
}

export type QuickDiffChangeType = 'add' | 'delete' | 'modify'

type LineRange = { startLineNumber: number; endLineNumberExclusive: number }

/** Monaco's line range mappings as VS Code's `toLineChanges` numbers them. */
export function toQuickDiffChanges(
  mappings: readonly { original: LineRange; modified: LineRange }[]
): QuickDiffChange[] {
  const side = (range: LineRange): [number, number] =>
    range.endLineNumberExclusive <= range.startLineNumber
      ? [range.startLineNumber - 1, 0]
      : [range.startLineNumber, range.endLineNumberExclusive - 1]
  return mappings.map(({ original, modified }) => {
    const [originalStartLineNumber, originalEndLineNumber] = side(original)
    const [modifiedStartLineNumber, modifiedEndLineNumber] = side(modified)
    return {
      originalStartLineNumber,
      originalEndLineNumber,
      modifiedStartLineNumber,
      modifiedEndLineNumber
    }
  })
}

export function sameQuickDiffChange(a: QuickDiffChange, b: QuickDiffChange): boolean {
  return (
    a.originalStartLineNumber === b.originalStartLineNumber &&
    a.originalEndLineNumber === b.originalEndLineNumber &&
    a.modifiedStartLineNumber === b.modifiedStartLineNumber &&
    a.modifiedEndLineNumber === b.modifiedEndLineNumber
  )
}

export function sameQuickDiffChanges(
  a: readonly QuickDiffChange[],
  b: readonly QuickDiffChange[]
): boolean {
  return a.length === b.length && a.every((change, i) => sameQuickDiffChange(change, b[i]))
}

export function quickDiffChangeType(change: QuickDiffChange): QuickDiffChangeType {
  if (change.originalEndLineNumber === 0) {
    return 'add'
  }
  return change.modifiedEndLineNumber === 0 ? 'delete' : 'modify'
}

export function quickDiffModifiedEndLine(change: QuickDiffChange): number {
  if (change.modifiedEndLineNumber === 0) {
    return change.modifiedStartLineNumber === 0 ? 1 : change.modifiedStartLineNumber
  }
  return change.modifiedEndLineNumber
}

export function lineIntersectsQuickDiffChange(
  lineNumber: number,
  change: QuickDiffChange
): boolean {
  // A deletion at the top of the file sits on line 1.
  if (
    lineNumber === 1 &&
    change.modifiedStartLineNumber === 0 &&
    change.modifiedEndLineNumber === 0
  ) {
    return true
  }
  return (
    lineNumber >= change.modifiedStartLineNumber &&
    lineNumber <= (change.modifiedEndLineNumber || change.modifiedStartLineNumber)
  )
}

/** The buffer lines a change marks: a deletion marks the line above it (line 1 at the top). */
export function quickDiffModifiedLines(change: QuickDiffChange): [number, number] {
  return [Math.max(1, change.modifiedStartLineNumber), quickDiffModifiedEndLine(change)]
}

/**
 * The change now covering lines a peek was showing (tracked through edits), preferring an exact
 * match; -1 when none overlaps.
 */
export function locateQuickDiffChange(
  changes: readonly QuickDiffChange[],
  startLineNumber: number,
  endLineNumber: number
): number {
  const exact = changes.findIndex((change) => {
    const [start, end] = quickDiffModifiedLines(change)
    return start === startLineNumber && end === endLineNumber
  })
  if (exact !== -1) {
    return exact
  }
  return changes.findIndex((change) => {
    const [start, end] = quickDiffModifiedLines(change)
    return start <= endLineNumber && end >= startLineNumber
  })
}

/** Like VS Code: inclusive counts a change the line is in; wraps to the first change. */
export function findNextQuickDiffChange(
  changes: readonly QuickDiffChange[],
  lineNumber: number,
  inclusive: boolean
): number {
  const index = changes.findIndex((change) =>
    inclusive
      ? quickDiffModifiedEndLine(change) >= lineNumber
      : change.modifiedStartLineNumber > lineNumber
  )
  return index === -1 ? 0 : index
}

export function findPreviousQuickDiffChange(
  changes: readonly QuickDiffChange[],
  lineNumber: number,
  inclusive: boolean
): number {
  for (let i = changes.length - 1; i >= 0; i--) {
    const change = changes[i]
    if (
      inclusive
        ? change.modifiedStartLineNumber <= lineNumber
        : quickDiffModifiedEndLine(change) < lineNumber
    ) {
      return i
    }
  }
  return changes.length - 1
}

type QuickDiffModifiedText = {
  getLineCount: () => number
  getLineMaxColumn: (lineNumber: number) => number
  getEOL: () => string
}

/** The edit on the modified text that restores the original lines of one change. */
export function quickDiffRevertEdit(
  change: QuickDiffChange,
  originalLines: readonly string[],
  modified: QuickDiffModifiedText
): { range: IRange; text: string } {
  const eol = modified.getEOL()
  const original = originalLines
    .slice(change.originalStartLineNumber - 1, change.originalEndLineNumber)
    .join(eol)
  const range = (
    startLineNumber: number,
    startColumn: number,
    endLineNumber: number,
    endColumn: number
  ): IRange => ({ startLineNumber, startColumn, endLineNumber, endColumn })
  const { modifiedStartLineNumber: start, modifiedEndLineNumber: end } = change
  const type = quickDiffChangeType(change)
  if (type === 'delete') {
    return start === 0
      ? { range: range(1, 1, 1, 1), text: original + eol }
      : {
          range: range(
            start,
            modified.getLineMaxColumn(start),
            start,
            modified.getLineMaxColumn(start)
          ),
          text: eol + original
        }
  }
  if (type === 'modify') {
    return { range: range(start, 1, end, modified.getLineMaxColumn(end)), text: original }
  }
  if (end < modified.getLineCount()) {
    return { range: range(start, 1, end + 1, 1), text: '' }
  }
  // Added lines at the end also take the line break before them.
  return start > 1
    ? {
        range: range(
          start - 1,
          modified.getLineMaxColumn(start - 1),
          end,
          modified.getLineMaxColumn(end)
        ),
        text: ''
      }
    : { range: range(1, 1, end, modified.getLineMaxColumn(end)), text: '' }
}
