import type { editor } from 'monaco-editor'
import type { GitUserIdentity } from '../../../../../shared/git/git-user-identity'
import { UNCOMMITTED_LINE } from './blame-line-mapping'
import type { LineBlame } from './git-blame-line-store'
import { formatInlineBlame, type InlineWorkingLine } from './git-inline-blame-format'
import { gitBlameHoverData, type GitBlameHoverData } from './git-blame-hover-data'

// monaco.editor.InjectedTextCursorStops.None: annotations aren't part of the editable line.
const NO_INJECTED_TEXT_CURSOR_STOPS = 3

export function getCursorLines(ed: editor.IStandaloneCodeEditor): Set<number> {
  return new Set(ed.getSelections()?.map((selection) => selection.positionLineNumber))
}

export function editedCursorLines(
  previousLines: Set<number>,
  currentLines: Set<number>,
  changes: readonly editor.IModelContentChange[]
): number[] {
  const edited: number[] = []
  let lineShift = 0
  // Monaco reports changes back-to-front in the pre-edit model's coordinates.
  for (const { range, text } of changes.toReversed()) {
    const addedLines = text.split('\n').length - 1
    if (
      [...previousLines].some(
        (line) => line >= range.startLineNumber && line <= range.endLineNumber
      )
    ) {
      const start = range.startLineNumber + lineShift
      for (const line of currentLines) {
        if (line >= start && line <= start + addedLines) {
          edited.push(line)
        }
      }
    }
    lineShift += addedLines - (range.endLineNumber - range.startLineNumber)
  }
  return edited
}

function inlineBlameDecoration(args: {
  model: editor.ITextModel
  lineNumber: number
  line: LineBlame
  hover: Pick<GitBlameHoverData, 'fileId' | 'viewStateId' | 'target'> | null
  currentUser: GitUserIdentity | null | undefined
  worktreeMtime: number | undefined
  conflicted: boolean
  indexLine: number | undefined
}): editor.IModelDeltaDecoration {
  const { model, lineNumber, line, hover, currentUser, worktreeMtime, conflicted, indexLine } = args
  const workingLine: InlineWorkingLine = conflicted
    ? 'conflict'
    : indexLine !== undefined && indexLine !== UNCOMMITTED_LINE
      ? 'staged'
      : 'uncommitted'
  const column = model.getLineMaxColumn(lineNumber)
  return {
    range: {
      startLineNumber: lineNumber,
      startColumn: column,
      endLineNumber: lineNumber,
      endColumn: column
    },
    options: {
      showIfCollapsed: true,
      after: {
        content: formatInlineBlame(line, currentUser, workingLine, worktreeMtime),
        inlineClassName: 'orca-git-blame-inline',
        inlineClassNameAffectsLetterSpacing: true,
        cursorStops: NO_INJECTED_TEXT_CURSOR_STOPS,
        attachedData:
          hover && gitBlameHoverData({ ...hover, line, workingLine, currentUser, worktreeMtime })
      }
    }
  }
}

export function collectInlineBlameDecorations(args: {
  model: editor.ITextModel
  cursorLines: Set<number>
  hiddenLines: Set<number>
  hover: Pick<GitBlameHoverData, 'fileId' | 'viewStateId' | 'target'> | null
  currentUser: GitUserIdentity | null | undefined
  worktreeMtime: number | undefined
  conflicted: boolean
  lineBlameAt: (lineNumber: number) => LineBlame | null
  indexLineAt: (lineNumber: number) => number | undefined
}): editor.IModelDeltaDecoration[] {
  const { cursorLines, hiddenLines, lineBlameAt, indexLineAt, ...options } = args
  for (const hiddenLine of hiddenLines) {
    if (!cursorLines.has(hiddenLine)) {
      hiddenLines.delete(hiddenLine)
    }
  }
  return [...cursorLines].flatMap((lineNumber) => {
    const line = hiddenLines.has(lineNumber) ? null : lineBlameAt(lineNumber)
    return line
      ? [
          inlineBlameDecoration({
            ...options,
            lineNumber,
            line,
            indexLine:
              line.kind === 'uncommitted' && !options.conflicted
                ? indexLineAt(lineNumber)
                : undefined
          })
        ]
      : []
  })
}
