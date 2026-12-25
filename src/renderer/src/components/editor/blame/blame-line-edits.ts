import type { editor } from 'monaco-editor'
import {
  UNCOMMITTED_LINE,
  updateBlameBufferMapping,
  type BlameBufferMapping
} from './blame-line-mapping'

type LineChange = {
  range: Pick<
    editor.IModelContentChange['range'],
    'startLineNumber' | 'startColumn' | 'endLineNumber'
  >
  text: string
}

export type BlameContentChange = {
  changes: readonly LineChange[]
  isUndoing: boolean
  isRedoing: boolean
  isFlush: boolean
}

/** Undo and redo return to a remembered version; older versions are inferred again. */
const MAX_REMEMBERED_VERSIONS = 50

/** An edited line: uncommitted, but back to `headLine` once its text matches HEAD's again. */
function editedFrom(value: number): number {
  return value >= 0 ? -2 - value : value
}

/**
 * Move each buffer line's HEAD line past `changes` (one content event, in Monaco's order), marking
 * only the lines they touched as uncommitted. A touched line keeps its HEAD line while its text
 * still matches it. Lines typed at column 1 push the old line down to the last one, which keeps
 * its remaining text, so a duplicate line inserted above another stays new.
 */
export function shiftBlameLines(
  lines: Int32Array,
  changes: readonly LineChange[],
  headLines: readonly string[],
  lineAt: (lineNumber: number) => string
): Int32Array {
  const next = Array.from(lines)
  for (const { range, text } of changes) {
    const segments = text.split(/\r\n|\r|\n/)
    const start = range.startLineNumber - 1
    const removed = range.endLineNumber - range.startLineNumber + 1
    const first = editedFrom(next[start] ?? UNCOMMITTED_LINE)
    const last = editedFrom(next[range.endLineNumber - 1] ?? UNCOMMITTED_LINE)
    const inserted = Array.from({ length: segments.length }, () => UNCOMMITTED_LINE)
    const lastIndex = segments.length - 1
    if (range.startColumn === 1 && (segments[lastIndex] === '' || removed === 1)) {
      inserted[lastIndex] = last
    } else {
      inserted[0] = first
      if (lastIndex > 0 && removed > 1) {
        inserted[lastIndex] = last
      }
    }
    next.splice(start, removed, ...inserted)
  }
  for (let index = 0; index < next.length; index++) {
    const value = next[index]
    if (value <= -2 && lineAt(index + 1) === headLines[-2 - value]) {
      next[index] = -2 - value
    }
  }
  return Int32Array.from(next)
}

type ChangedModel = Pick<
  editor.ITextModel,
  'getAlternativeVersionId' | 'getLineContent' | 'getLineCount'
>

/**
 * One change from 1:1 whose text is the whole new buffer replaced all of the old text, as an
 * outside reload does without `isFlush`.
 */
function replacesWholeText(changes: readonly LineChange[], model: ChangedModel): boolean {
  if (changes.length !== 1) {
    return false
  }
  const { range, text } = changes[0]
  if (range.startLineNumber !== 1 || range.startColumn !== 1) {
    return false
  }
  const segments = text.split(/\r\n|\r|\n/)
  const lineCount = model.getLineCount()
  return lineCount === segments.length && model.getLineContent(lineCount) === segments.at(-1)
}

/**
 * The mapping after one content event: local edits shift it, undo and redo recall the version they
 * return to, and a whole-text replacement (or a version not remembered) leaves it to be inferred
 * from a diff again (null).
 */
export function applyBlameContentChange(
  mapping: BlameBufferMapping | null,
  change: BlameContentChange,
  model: ChangedModel,
  headLines: readonly string[] | undefined,
  history: Map<number, Int32Array>
): BlameBufferMapping | null {
  if (change.isFlush || !headLines) {
    return null
  }
  const versionId = model.getAlternativeVersionId()
  if (change.isUndoing || change.isRedoing) {
    const lines = history.get(versionId)
    return lines ? { versionId, lines } : null
  }
  if (!mapping?.lines || replacesWholeText(change.changes, model)) {
    return null
  }
  const lines = shiftBlameLines(mapping.lines, change.changes, headLines, (lineNumber) =>
    model.getLineContent(lineNumber)
  )
  return { versionId, lines }
}

/** Keep `mapping` for undo and redo to return to. */
export function rememberBlameLines(
  history: Map<number, Int32Array>,
  mapping: BlameBufferMapping | null
): void {
  if (!mapping?.lines || history.get(mapping.versionId) === mapping.lines) {
    return
  }
  history.delete(mapping.versionId)
  history.set(mapping.versionId, mapping.lines)
  if (history.size > MAX_REMEMBERED_VERSIONS) {
    const oldest = history.keys().next()
    if (!oldest.done) {
      history.delete(oldest.value)
    }
  }
}

/**
 * One editor's buffer → HEAD line mapping: diffed against `baseline` when first needed, then
 * moved by edits and recalled on undo and redo.
 */
export function createBlameLineTracker(
  baseline: () => { headLines?: string[]; indexLines?: string[] }
) {
  let mapping: BlameBufferMapping | null = null
  const history = new Map<number, Int32Array>()
  const map = (model: editor.ITextModel, includeIndex = false): void => {
    const { headLines, indexLines } = baseline()
    mapping = updateBlameBufferMapping(
      mapping,
      model,
      headLines,
      includeIndex ? indexLines : undefined
    )
    rememberBlameLines(history, mapping)
  }
  return {
    /** A new index text maps again; a new HEAD text also forgets the versions undo returns to. */
    reset(baselineChanged: 'head' | 'index'): void {
      if (baselineChanged === 'index') {
        mapping = mapping && { versionId: mapping.versionId, lines: mapping.lines }
        return
      }
      mapping = null
      history.clear()
    },
    map,
    headLineAt: (lineNumber: number): number | undefined => mapping?.lines?.[lineNumber - 1],
    indexLineAt: (model: editor.ITextModel, lineNumber: number): number | undefined => {
      map(model, true)
      return mapping?.index?.[lineNumber - 1]
    },
    applyChange(change: BlameContentChange, model: editor.ITextModel): void {
      mapping = applyBlameContentChange(mapping, change, model, baseline().headLines, history)
      rememberBlameLines(history, mapping)
    }
  }
}
