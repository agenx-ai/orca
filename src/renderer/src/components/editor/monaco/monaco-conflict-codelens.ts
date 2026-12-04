import type * as Monaco from 'monaco-editor'
import type { editor, IDisposable, languages } from 'monaco-editor'
import { translate } from '@/i18n/i18n'
import { forEachLine } from '../model-lifetime/buffer-text/text-line-offsets'
import { findGitConflictBlocks } from './monaco-conflict-decorations'

export type ConflictAcceptChoice = 'current' | 'incoming' | 'both'

const ACCEPT_COMMAND = 'orca.mergeConflict.accept'
const CHOICES: readonly ConflictAcceptChoice[] = ['current', 'incoming', 'both']

/**
 * VS Code merge-conflict's accept edit for the block starting at `startLine`, as offsets: the
 * block runs from its start marker through the end marker's line break; a side that is only a
 * newline resolves to nothing.
 */
export function buildConflictAcceptEdit(
  content: string,
  startLine: number,
  choice: ConflictAcceptChoice
): { start: number; end: number; text: string } | null {
  const block = findGitConflictBlocks(content).find(
    (candidate) => candidate.startLine === startLine
  )
  if (!block) {
    return null
  }
  const lineStarts: number[] = []
  const lineEnds: number[] = []
  forEachLine(content, (lineStart, lineEnd, lineNumber) => {
    lineStarts[lineNumber] = lineStart
    lineEnds[lineNumber] = lineEnd
  })
  const startOf = (lineNumber: number): number => lineStarts[lineNumber] ?? content.length
  const current = content.slice(
    startOf(block.startLine + 1),
    startOf(block.baseLine ?? block.separatorLine)
  )
  const incoming = content.slice(startOf(block.separatorLine + 1), startOf(block.endLine))
  const end =
    block.endLine + 1 < lineStarts.length
      ? startOf(block.endLine + 1)
      : (lineEnds[block.endLine] ?? content.length)
  const side = choice === 'current' ? current : incoming
  const text = choice === 'both' ? current + incoming : side === '\n' || side === '\r\n' ? '' : side
  return { start: startOf(block.startLine), end, text }
}

/**
 * The accept edit a lens built at `versionId` asks for. Null once the model has changed since:
 * another block may now sit on the lens's line, so a stale click waits for the refreshed lenses.
 */
export function buildConflictLensAcceptEdit(
  model: Pick<editor.ITextModel, 'getValue' | 'getVersionId'>,
  versionId: number,
  startLine: number,
  choice: ConflictAcceptChoice
): { start: number; end: number; text: string } | null {
  if (model.getVersionId() !== versionId) {
    return null
  }
  return buildConflictAcceptEdit(model.getValue(), startLine, choice)
}

const trackedEditors = new Set<editor.ICodeEditor>()
const changeListeners = new Set<() => void>()

function notifyTrackedEditorsChanged(): void {
  for (const listener of changeListeners) {
    listener()
  }
}

function writableEditorsFor(model: editor.ITextModel): editor.ICodeEditor[] {
  return [...trackedEditors].filter(
    (candidate) => candidate.getModel() === model && candidate.getRawOptions().readOnly !== true
  )
}

/** Offer accept lenses in this editor; the provider shows them only above conflict blocks. */
export function trackConflictCodeLensEditor(codeEditor: editor.ICodeEditor): IDisposable {
  trackedEditors.add(codeEditor)
  notifyTrackedEditorsChanged()
  return {
    dispose: () => {
      trackedEditors.delete(codeEditor)
      notifyTrackedEditorsChanged()
    }
  }
}

function choiceTitle(choice: ConflictAcceptChoice): string {
  switch (choice) {
    case 'current':
      return translate('editor.mergeConflict.acceptCurrent', 'Accept Current Change')
    case 'incoming':
      return translate('editor.mergeConflict.acceptIncoming', 'Accept Incoming Change')
    case 'both':
      return translate('editor.mergeConflict.acceptBoth', 'Accept Both Changes')
  }
}

function isConflictAcceptChoice(value: unknown): value is ConflictAcceptChoice {
  return value === 'current' || value === 'incoming' || value === 'both'
}

function acceptConflict(
  monaco: typeof Monaco,
  uri: unknown,
  versionId: unknown,
  startLine: unknown,
  choice: unknown
): void {
  if (
    typeof uri !== 'string' ||
    typeof versionId !== 'number' ||
    typeof startLine !== 'number' ||
    !isConflictAcceptChoice(choice)
  ) {
    return
  }
  const model = monaco.editor.getModel(monaco.Uri.parse(uri))
  const editors = model ? writableEditorsFor(model) : []
  const codeEditor = editors.find((candidate) => candidate.hasTextFocus()) ?? editors[0]
  if (!model || !codeEditor) {
    return
  }
  const edit = buildConflictLensAcceptEdit(model, versionId, startLine, choice)
  if (!edit) {
    return
  }
  const start = model.getPositionAt(edit.start)
  const end = model.getPositionAt(edit.end)
  // One undo step, like VS Code's accept; the buffer stays dirty until the user saves.
  codeEditor.pushUndoStop()
  codeEditor.executeEdits('merge-conflict', [
    {
      range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column),
      text: edit.text
    }
  ])
  codeEditor.pushUndoStop()
}

let installed: typeof Monaco | null = null

/** Accept Current / Incoming / Both lenses above each conflict block, as VS Code's merge-conflict. */
export function installMergeConflictCodeLens(monaco: typeof Monaco): void {
  if (installed === monaco) {
    return
  }
  installed = monaco
  monaco.editor.registerCommand(ACCEPT_COMMAND, (_accessor, uri, versionId, startLine, choice) =>
    acceptConflict(monaco, uri, versionId, startLine, choice)
  )
  const provider: languages.CodeLensProvider = {
    onDidChange: (listener) => {
      const notify = (): void => listener(provider)
      changeListeners.add(notify)
      return { dispose: () => changeListeners.delete(notify) }
    },
    provideCodeLenses: (model) => {
      const lenses: languages.CodeLens[] = []
      if (writableEditorsFor(model).length > 0) {
        const versionId = model.getVersionId()
        for (const block of findGitConflictBlocks(model.getValue())) {
          for (const choice of CHOICES) {
            lenses.push({
              range: new monaco.Range(block.startLine, 1, block.startLine, 1),
              command: {
                id: ACCEPT_COMMAND,
                title: choiceTitle(choice),
                arguments: [model.uri.toString(), versionId, block.startLine, choice]
              }
            })
          }
        }
      }
      return { lenses, dispose: () => {} }
    }
  }
  monaco.languages.registerCodeLensProvider('*', provider)
}
