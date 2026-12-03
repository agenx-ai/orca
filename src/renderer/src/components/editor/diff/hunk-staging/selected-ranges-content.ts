import type { editor } from 'monaco-editor'
import type { QuickDiffChange } from '../../quick-diff/quick-diff-changes'

/** VS Code's line change shape (`staging.ts`), shared with quick diff. */
export type LineChange = QuickDiffChange

/** A selection's lines, as Monaco's `Selection` carries them (1-based, inclusive). */
export type SelectedLines = { startLineNumber: number; endLineNumber: number }

type LineRange = { start: number; end: number }

/** Line offsets of a text as a Monaco model splits it: on `\r\n`, `\n` or `\r`. */
class TextLines {
  private readonly starts: number[] = [0]
  private readonly lengths: number[] = []

  constructor(readonly text: string) {
    let lineStart = 0
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i)
      if (ch !== 10 && ch !== 13) {
        continue
      }
      this.lengths.push(i - lineStart)
      if (ch === 13 && text.charCodeAt(i + 1) === 10) {
        i++
      }
      lineStart = i + 1
      this.starts.push(lineStart)
    }
    this.lengths.push(text.length - lineStart)
  }

  get count(): number {
    return this.starts.length
  }

  /** Content length of a 0-based line, without its line break. */
  length(line: number): number {
    return this.lengths[line] ?? 0
  }

  /** A 0-based position clamped into the text, as a TextDocument validates it. */
  private offset(line: number, character: number): number {
    if (line < 0) {
      return 0
    }
    if (line >= this.count) {
      return this.text.length
    }
    return this.starts[line] + Math.min(character, this.lengths[line])
  }

  /** `getText(new Range(...))`; a reversed range reads the same text. */
  slice(startLine: number, startChar: number, endLine: number, endChar: number): string {
    const a = this.offset(startLine, startChar)
    const b = this.offset(endLine, endChar)
    return this.text.slice(Math.min(a, b), Math.max(a, b))
  }
}

/**
 * VS Code's `applyLineChanges`: `original` with the modified side of `changes` applied. Untouched
 * lines keep the original's line breaks; applied lines keep the modified text's.
 */
export function applyLineChanges(
  original: string,
  modified: string,
  changes: readonly LineChange[]
): string {
  const o = new TextLines(original)
  const m = new TextLines(modified)
  const result: string[] = []
  let currentLine = 0
  for (const diff of changes) {
    const isInsertion = diff.originalEndLineNumber === 0
    const isDeletion = diff.modifiedEndLineNumber === 0
    let endLine = isInsertion ? diff.originalStartLineNumber : diff.originalStartLineNumber - 1
    let endCharacter = 0
    // A deletion at the end also drops the line break before the deleted lines.
    if (isDeletion && diff.originalEndLineNumber === o.count) {
      endLine -= 1
      endCharacter = o.length(endLine)
    }
    result.push(o.slice(currentLine, 0, endLine, endCharacter))
    if (!isDeletion) {
      let fromLine = diff.modifiedStartLineNumber - 1
      let fromCharacter = 0
      // An insertion at the end starts after the previous line, taking the line break before it.
      if (isInsertion && diff.originalStartLineNumber === o.count) {
        fromLine -= 1
        fromCharacter = m.length(fromLine)
      }
      result.push(m.slice(fromLine, fromCharacter, diff.modifiedEndLineNumber, 0))
    }
    currentLine = isInsertion ? diff.originalStartLineNumber : diff.originalEndLineNumber
  }
  result.push(o.slice(currentLine, 0, o.count, 0))
  return result.join('')
}

/** Selections as sorted line ranges; overlapping or adjacent ones merge. */
function toLineRanges(selections: readonly SelectedLines[]): LineRange[] {
  const sorted = selections
    .map((s) => ({
      start: Math.min(s.startLineNumber, s.endLineNumber),
      end: Math.max(s.startLineNumber, s.endLineNumber)
    }))
    .sort((a, b) => a.start - b.start)
  const merged: LineRange[] = []
  for (const range of sorted) {
    const last = merged.at(-1)
    if (last && range.start <= last.end + 1) {
      last.end = Math.max(last.end, range.end)
    } else {
      merged.push({ ...range })
    }
  }
  return merged
}

/**
 * Whether a range of modified lines touches a change. A deletion sits between the line above it
 * and the line below, so it touches both (VS Code's `getModifiedRange`).
 */
function touches(change: LineChange, range: LineRange, modifiedLineCount: number): boolean {
  if (change.modifiedEndLineNumber === 0) {
    const above = change.modifiedStartLineNumber
    const first = Math.max(1, above)
    const last = above === 0 || above >= modifiedLineCount ? first : above + 1
    return range.start <= last && range.end >= first
  }
  return range.start <= change.modifiedEndLineNumber && range.end >= change.modifiedStartLineNumber
}

/** VS Code's `intersectDiffWithRange` on whole lines. */
function intersect(
  change: LineChange,
  range: LineRange,
  modifiedLineCount: number
): LineChange | null {
  if (!touches(change, range, modifiedLineCount)) {
    return null
  }
  if (change.modifiedEndLineNumber === 0) {
    return change
  }
  const modifiedStartLineNumber = Math.max(range.start, change.modifiedStartLineNumber)
  const modifiedEndLineNumber = Math.min(range.end, change.modifiedEndLineNumber)
  // Same number of lines on both sides: assume they pair up line by line.
  if (
    change.originalEndLineNumber - change.originalStartLineNumber ===
    change.modifiedEndLineNumber - change.modifiedStartLineNumber
  ) {
    const delta = modifiedStartLineNumber - change.modifiedStartLineNumber
    const length = modifiedEndLineNumber - modifiedStartLineNumber
    return {
      originalStartLineNumber: change.originalStartLineNumber + delta,
      originalEndLineNumber: change.originalStartLineNumber + delta + length,
      modifiedStartLineNumber,
      modifiedEndLineNumber
    }
  }
  return { ...change, modifiedStartLineNumber, modifiedEndLineNumber }
}

function invertLineChange(change: LineChange): LineChange {
  return {
    originalStartLineNumber: change.modifiedStartLineNumber,
    originalEndLineNumber: change.modifiedEndLineNumber,
    modifiedStartLineNumber: change.originalStartLineNumber,
    modifiedEndLineNumber: change.originalEndLineNumber
  }
}

/** The parts of `changes` inside the selected lines (VS Code's stage/unstageSelectedRanges). */
export function selectLineChanges(
  changes: readonly LineChange[],
  selections: readonly SelectedLines[],
  modifiedLineCount: number
): LineChange[] {
  const ranges = toLineRanges(selections)
  return changes.flatMap((change) => {
    for (const range of ranges) {
      const part = intersect(change, range, modifiedLineCount)
      if (part) {
        return [part]
      }
    }
    return []
  })
}

function lineCount(text: string): number {
  return new TextLines(text).count
}

/** The new index text for Stage Selected Ranges; null when no change is selected. */
export function stageSelectedRanges(args: {
  index: string
  worktree: string
  changes: readonly LineChange[]
  selections: readonly SelectedLines[]
}): string | null {
  const selected = selectLineChanges(args.changes, args.selections, lineCount(args.worktree))
  return selected.length > 0 ? applyLineChanges(args.index, args.worktree, selected) : null
}

/**
 * The new index text for Unstage Selected Ranges on a HEAD ↔ index diff: the selected parts are
 * turned back to HEAD's lines. Null when no change is selected.
 */
export function unstageSelectedRanges(args: {
  head: string
  index: string
  changes: readonly LineChange[]
  selections: readonly SelectedLines[]
}): string | null {
  const selected = selectLineChanges(args.changes, args.selections, lineCount(args.index))
  return selected.length > 0
    ? applyLineChanges(args.index, args.head, selected.map(invertLineChange))
    : null
}

/**
 * The new working text for Revert Selected Ranges: every change the selection touches goes back to
 * the index's lines. The rest of the working text stays as is, including changes the diff hides
 * (such as trimmed whitespace). Null when the selection touches none.
 */
export function revertSelectedRanges(args: {
  index: string
  worktree: string
  changes: readonly LineChange[]
  selections: readonly SelectedLines[]
}): string | null {
  const ranges = toLineRanges(args.selections)
  const count = lineCount(args.worktree)
  const touched = args.changes.filter((change) =>
    ranges.some((range) => touches(change, range, count))
  )
  return touched.length > 0
    ? applyLineChanges(args.worktree, args.index, touched.map(invertLineChange))
    : null
}

const UTF8_BOM = '\uFEFF'

/** Monaco's `getValue()` drops a BOM; text computed from a model takes the BOM the model had. */
export function withModelBom(
  model: Pick<editor.ITextModel, 'getValueLength'>,
  text: string
): string {
  return model.getValueLength(undefined, true) > model.getValueLength() ? UTF8_BOM + text : text
}

/**
 * Decides the index write for partial stage/unstage: unstaging down to empty removes the index
 * entry only when HEAD is proven to lack the path (a new non-rename file); a tracked empty file
 * writes an empty blob so its staged index mode stays intact. Both omit any BOM from the index side.
 */
export function resolveHunkIndexWrite(args: {
  mode: 'unstaged' | 'staged'
  text: string
  original: Pick<editor.ITextModel, 'getValueLength'>
  indexSide: Pick<editor.ITextModel, 'getValueLength'>
  isRename?: boolean
  /** True only when HEAD is proven to lack the path, never for a tracked empty file. */
  originalMissing?: boolean
}): { content: string; unstagePath: boolean } {
  const emptyHead =
    args.mode === 'staged' &&
    args.text === '' &&
    args.original.getValueLength(undefined, true) === 0
  return {
    content: emptyHead ? '' : withModelBom(args.indexSide, args.text),
    unstagePath: emptyHead && args.originalMissing === true && !args.isRename
  }
}
