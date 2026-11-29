import type { editor } from 'monaco-editor'
import type { GitUserIdentity } from '../../../../../shared/git/git-user-identity'
import { UNCOMMITTED_LINE } from './blame-line-mapping'
import type { LineBlame } from './git-blame-line-store'
import { formatInlineBlame, type InlineWorkingLine } from './git-inline-blame-format'
import type { GitBlameHoverData } from './git-blame-hover-data'

type InlineBlameAnnotation = {
  lineNumber: number
  column: number
  content: string
  hover: GitBlameHoverData | null
}

const INLINE_BLAME_CLASS = 'orca-git-blame-inline'
const hoverByClass = new Map<string, { lineNumber: number; data: GitBlameHoverData }>()
let nextOwner = 0

/** The hover data of the annotation `element` draws on `lineNumber`, if it is one. */
export function inlineBlameHoverData(
  element: Element | null,
  lineNumber: number | undefined
): GitBlameHoverData | undefined {
  if (!element?.classList.contains(INLINE_BLAME_CLASS)) {
    return undefined
  }
  for (const className of element.classList) {
    const hover = hoverByClass.get(className)
    if (hover) {
      return hover.lineNumber === lineNumber ? hover.data : undefined
    }
  }
  return undefined
}

function cssString(text: string): string {
  return text.replace(/["\\\n\r\f]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `)
}

/**
 * Draws annotations as `::after` content at the line end, as VS Code draws an extension's `after`
 * text: it takes no column, so the cursor, clicks, selection and wrapping ignore it.
 */
export function createInlineBlameDecorations(ed: editor.IStandaloneCodeEditor): {
  set: (args: Parameters<typeof collectInlineBlameDecorations>[0]) => void
  clear: () => void
  dispose: () => void
} {
  const collection = ed.createDecorationsCollection()
  nextOwner += 1
  const owner = nextOwner
  let serial = 0
  let style: HTMLStyleElement | null = null
  // Monaco redraws a line only when its decoration classes change, so each line and text gets its
  // own class; a reused class would keep a stale line width or match another line's old DOM.
  let classByKey = new Map<string, string>()
  let rulesText = ''
  let drawn = ''
  const release = (): void => {
    for (const className of classByKey.values()) {
      hoverByClass.delete(className)
    }
    classByKey = new Map()
  }
  const clear = (): void => {
    release()
    rulesText = ''
    drawn = ''
    if (style) {
      style.textContent = ''
    }
    collection.clear()
  }
  return {
    set: (args) => {
      const previous = classByKey
      classByKey = new Map()
      const rules: string[] = []
      const drawnParts: string[] = []
      const decorations = collectInlineBlameDecorations(args).map(
        ({ lineNumber, column, content, hover }) => {
          const key = `${lineNumber}\n${content}`
          let className = previous.get(key)
          if (className) {
            previous.delete(key)
          } else {
            serial += 1
            className = `${INLINE_BLAME_CLASS}-${owner}-${serial}`
          }
          classByKey.set(key, className)
          if (hover) {
            hoverByClass.set(className, { lineNumber, data: hover })
          } else {
            hoverByClass.delete(className)
          }
          rules.push(`.${className}::after { content: "${cssString(content)}"; }`)
          drawnParts.push(`${className}:${lineNumber}:${column}`)
          return {
            range: {
              startLineNumber: lineNumber,
              startColumn: column,
              endLineNumber: lineNumber,
              endColumn: column
            },
            options: {
              showIfCollapsed: true,
              afterContentClassName: `${INLINE_BLAME_CLASS} ${className}`
            }
          }
        }
      )
      for (const className of previous.values()) {
        hoverByClass.delete(className)
      }
      const nextRules = rules.join('\n')
      if (nextRules !== rulesText) {
        rulesText = nextRules
        if (!style) {
          const doc = ed.getContainerDomNode().ownerDocument
          style = doc.head.appendChild(doc.createElement('style'))
        }
        style.textContent = nextRules
      }
      const nextDrawn = `${args.model.id} ${drawnParts.join(' ')}`
      // The collection can lose its decorations when the editor swaps models.
      if (nextDrawn !== drawn || collection.length !== decorations.length) {
        drawn = nextDrawn
        collection.set(decorations)
      }
    },
    clear,
    dispose: () => {
      clear()
      style?.remove()
    }
  }
}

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

function inlineBlameAnnotation(args: {
  model: editor.ITextModel
  lineNumber: number
  line: LineBlame
  hover: Pick<GitBlameHoverData, 'fileId' | 'viewStateId' | 'target'> | null
  currentUser: GitUserIdentity | null | undefined
  worktreeMtime: number | undefined
  conflicted: boolean
  indexLine: number | undefined
}): InlineBlameAnnotation {
  const { model, lineNumber, line, hover, currentUser, worktreeMtime, conflicted, indexLine } = args
  const workingLine: InlineWorkingLine = conflicted
    ? 'conflict'
    : indexLine !== undefined && indexLine !== UNCOMMITTED_LINE
      ? 'staged'
      : 'uncommitted'
  return {
    lineNumber,
    column: model.getLineMaxColumn(lineNumber),
    content: formatInlineBlame(line, currentUser, workingLine, worktreeMtime),
    hover: hover && { ...hover, line, workingLine, currentUser, worktreeMtime }
  }
}

function collectInlineBlameDecorations(args: {
  model: editor.ITextModel
  cursorLines: Set<number>
  hiddenLines: Set<number>
  hover: Pick<GitBlameHoverData, 'fileId' | 'viewStateId' | 'target'> | null
  currentUser: GitUserIdentity | null | undefined
  worktreeMtime: number | undefined
  conflicted: boolean
  lineBlameAt: (lineNumber: number) => LineBlame | null
  indexLineAt: (lineNumber: number) => number | undefined
}): InlineBlameAnnotation[] {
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
          inlineBlameAnnotation({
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
