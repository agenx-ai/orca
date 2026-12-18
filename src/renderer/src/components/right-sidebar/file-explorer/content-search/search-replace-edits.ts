import type { SearchMatch } from '../../../../../../shared/file-search/code-search-types'
import {
  buildReplacement,
  buildTextSearchRegExp,
  searchMatchGroups,
  type TextReplaceOptions,
  type TextSearchOptions
} from './search-replace-text'

const BOM = '\uFEFF'

export type LineEnding = '\n' | '\r\n'

/** `offset` indexes the full text (BOM included); `line` is the result's line. */
export type SearchReplaceEdit = { offset: number; length: number; text: string; line: number }

export type SearchReplaceEditPlan = {
  content: string
  edits: SearchReplaceEdit[]
  /** Results whose text no longer matches at their range; written nowhere. */
  skipped: number
  /** The pattern is not a valid JS regex, so no capture groups can be read. */
  invalidPattern: boolean
}

/** The file's own line ending, from its first line break; LF for a single line. */
export function textLineEnding(text: string): LineEnding {
  const newline = text.indexOf('\n')
  return newline > 0 && text[newline - 1] === '\r' ? '\r\n' : '\n'
}

// ripgrep's Unicode `\w`; `-w` wants a non-word character (or the line edge) on both sides.
const WORD_CHAR = /[\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\p{Join_Control}]/u

function hasWordBoundaries(lineText: string, start: number, end: number): boolean {
  const before = Array.from(lineText.slice(Math.max(0, start - 2), start)).at(-1) ?? ''
  const after = lineText.codePointAt(end)
  return (
    !WORD_CHAR.test(before) && (after === undefined || !WORD_CHAR.test(String.fromCodePoint(after)))
  )
}

function lineStartsOf(text: string): number[] {
  const starts = [0]
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) {
    starts.push(index + 1)
  }
  return starts
}

/**
 * Plans replacing exactly the listed results, at the ranges search reported (VS Code's createEdits).
 * ripgrep columns skip a leading BOM, so lines are read without it and the BOM is kept on write.
 * A result is skipped when the text at its range differs from what search saw there, or, for a
 * whole-word search, when a neighbouring character no longer ends the word.
 */
export function planSearchReplaceEdits(
  text: string,
  matches: readonly SearchMatch[],
  options: TextSearchOptions,
  replace: TextReplaceOptions,
  eol: LineEnding = textLineEnding(text)
): SearchReplaceEditPlan {
  const invalidPattern = options.useRegex && buildTextSearchRegExp(options) === null
  if (invalidPattern) {
    return { content: text, edits: [], skipped: matches.length, invalidPattern }
  }
  const bom = text.startsWith(BOM) ? BOM.length : 0
  const body = text.slice(bom)
  const lineStarts = lineStartsOf(body)
  const ordered = [...matches].sort((a, b) => a.line - b.line || a.column - b.column)
  const edits: SearchReplaceEdit[] = []
  let skipped = 0
  let lastEnd = -1
  for (const match of ordered) {
    const lineStart = lineStarts[match.line - 1]
    const start = match.column - 1
    if (lineStart === undefined || start < 0) {
      skipped += 1
      continue
    }
    const next = lineStarts[match.line]
    const lineEnd = next === undefined ? body.length : next - 1
    const lineText = body.slice(lineStart, body[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd)
    const matched = lineText.slice(start, start + match.matchLength)
    // A truncated result line holds only part of the match; check what it holds.
    const shownStart = (match.displayColumn ?? match.column) - 1
    const shownLength = match.displayMatchLength ?? match.matchLength
    const shown = match.lineContent.slice(shownStart, shownStart + shownLength)
    const groups =
      matched.length === match.matchLength &&
      matched.slice(0, shownLength) === shown &&
      (!options.wholeWord || hasWordBoundaries(lineText, start, start + match.matchLength))
        ? searchMatchGroups(lineText, start, matched, options)
        : null
    const offset = bom + lineStart + start
    if (!groups || offset < lastEnd) {
      skipped += 1
      continue
    }
    edits.push({
      offset,
      length: match.matchLength,
      text: buildReplacement(groups, options, replace).replace(/\r?\n/g, eol),
      line: match.line
    })
    lastEnd = offset + match.matchLength
  }
  let content = ''
  let cursor = 0
  for (const edit of edits) {
    content += text.slice(cursor, edit.offset) + edit.text
    cursor = edit.offset + edit.length
  }
  return { content: content + text.slice(cursor), edits, skipped, invalidPattern }
}

/** Where `line` of the original lands after the edits, for revealing a match in the preview. */
export function lineAfterSearchReplace(edits: readonly SearchReplaceEdit[], line: number): number {
  let shift = 0
  for (const edit of edits) {
    if (edit.line >= line) {
      break
    }
    shift += edit.text.split('\n').length - 1
  }
  return line + shift
}
