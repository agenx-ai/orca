import type { editor } from 'monaco-editor'
import { diffArrays } from 'diff'
import { withoutByteOrderMark } from '../../../../../shared/text/byte-order-mark'
import type { GitBlameResult } from '../../../../../shared/git/blame/git-blame-types'
import type { LineBlame } from './git-blame-line-store'

/** Pathological diffs give up rather than stall typing; blame then hides until the next edit. */
const DIFF_TIMEOUT_MS = 50

export const UNCOMMITTED_LINE = -1

/** Split like Monaco does: its lines hold no BOM, and `\r` is ignored so CRLF checkouts don't read as edits. */
export function splitBlameLines(text: string): string[] {
  return withoutByteOrderMark(text)
    .split('\n')
    .map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
}

/**
 * Map each buffer line (0-based) to the HEAD line it came from, or UNCOMMITTED_LINE for lines
 * added or changed since HEAD. Returns null when the diff gave up.
 */
export function mapBufferLinesToHead(
  headLines: string[],
  bufferLines: string[]
): Int32Array | null {
  const changes = diffArrays(headLines, bufferLines, { timeout: DIFF_TIMEOUT_MS })
  if (!changes) {
    return null
  }
  const mapping = new Int32Array(bufferLines.length)
  let headLine = 0
  let bufferLine = 0
  for (const change of changes) {
    const count = change.count
    if (change.removed) {
      headLine += count
    } else if (change.added) {
      mapping.fill(UNCOMMITTED_LINE, bufferLine, bufferLine + count)
      bufferLine += count
    } else {
      for (let i = 0; i < count; i++) {
        mapping[bufferLine++] = headLine++
      }
    }
  }
  return mapping
}

function rangeIndexForHeadLine(ranges: number[], headLine: number): number {
  const line = headLine + 1
  let low = 0
  let high = ranges.length / 3 - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    const start = ranges[mid * 3]
    if (line < start) {
      high = mid - 1
    } else if (line >= start + ranges[mid * 3 + 1]) {
      low = mid + 1
    } else {
      return mid
    }
  }
  return -1
}

export function blameForMappedHeadLine(
  blame: Extract<GitBlameResult, { kind: 'ready' }> | undefined,
  headLine: number | undefined
): LineBlame | null {
  if (!blame || headLine === undefined) {
    return null
  }
  // Below UNCOMMITTED_LINE: a line edited from a HEAD line (blame-line-edits).
  if (headLine <= UNCOMMITTED_LINE) {
    return { kind: 'uncommitted' }
  }
  const range = rangeIndexForHeadLine(blame.ranges, headLine)
  const commit = range === -1 ? undefined : blame.commits[blame.ranges[range * 3 + 2]]
  if (!commit) {
    return null
  }
  const origin = blame.origins?.[range]
  return {
    kind: 'commit',
    commit,
    origin: origin && {
      originalLine: origin.originalStartLine + headLine + 1 - blame.ranges[range * 3],
      originalPath: origin.originalPath,
      previous: origin.previous
    }
  }
}

export type BlameBufferMapping = {
  versionId: number
  lines: Int32Array | null
  index?: Int32Array | null
}

export function updateBlameBufferMapping(
  previous: BlameBufferMapping | null,
  model: editor.ITextModel,
  headLines?: string[],
  indexLines?: string[]
): BlameBufferMapping {
  const versionId = model.getAlternativeVersionId()
  const mapping =
    previous?.versionId === versionId
      ? previous
      : {
          versionId,
          lines: headLines ? mapBufferLinesToHead(headLines, model.getLinesContent()) : null
        }
  if (indexLines && mapping.index === undefined) {
    mapping.index = mapBufferLinesToHead(indexLines, model.getLinesContent())
  }
  return mapping
}
