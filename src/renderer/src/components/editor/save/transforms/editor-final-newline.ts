import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { editor } from 'monaco-editor'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import {
  editorBufferIdOfView,
  editorBufferViewIds
} from '@/store/slices/editor/buffers/editor-buffer-views'
import { getFileComparisonModel } from '../../diff/monaco-view/diff-monaco-model-disposal'
import { editorTabModelUri } from '../queue/editor-save-disk-precondition'
import { hasPendingEditorBufferChange } from '../flush/editor-pending-flush'
import { normalizeToModelEol } from '../../model-lifetime/buffer-text/monaco-content-sync'
import {
  beginProgrammaticContentSync,
  endProgrammaticContentSync
} from '../../model-lifetime/buffer-text/monaco-programmatic-sync'

export function needsFinalNewline(text: string): boolean {
  return text !== '' && !text.endsWith('\n') && !text.endsWith('\r')
}

function finalLineEnding(text: string, modelEol: string | undefined): '\n' | '\r\n' {
  const lastLf = text.lastIndexOf('\n')
  if (lastLf !== -1) {
    return text[lastLf - 1] === '\r' ? '\r\n' : '\n'
  }
  return modelEol === '\r\n' ? '\r\n' : '\n'
}

function isUniformLineEnding(text: string, eol: '\n' | '\r\n'): boolean {
  return eol === '\n' ? !text.includes('\r') : !/\r(?!\n)|(?<!\r)\n/.test(text)
}

type MonacoRegistry = NonNullable<ReturnType<typeof editorModelRegistry.get>>

function applySaveTextToModel(
  registry: MonacoRegistry,
  model: editor.ITextModel,
  currentModel: string,
  text: string,
  eol: '\n' | '\r\n',
  syncKey = model.uri.toString()
): void {
  const uniformEol = isUniformLineEnding(text, eol)
  const modelText = uniformEol ? text : normalizeToModelEol(text, model, currentModel)
  const modelEol = uniformEol ? eol : model.getEOL()
  const editors = registry.editor.getEditors().filter((editor) => editor.getModel() === model)
  const views = editors.map((editor) => ({
    editor,
    viewState: editor.saveViewState(),
    selections: editor.getSelections()
  }))
  const range = model.getFullModelRange()
  const append = modelText.startsWith(currentModel)
  const end = range.getEndPosition()
  beginProgrammaticContentSync(syncKey)
  try {
    model.pushStackElement()
    if (model.getEOL() !== modelEol) {
      model.pushEOL(
        modelEol === '\r\n'
          ? registry.editor.EndOfLineSequence.CRLF
          : registry.editor.EndOfLineSequence.LF
      )
    }
    model.pushEditOperations(
      [],
      [
        {
          range: append
            ? {
                startLineNumber: end.lineNumber,
                startColumn: end.column,
                endLineNumber: end.lineNumber,
                endColumn: end.column
              }
            : range,
          text: append ? modelText.slice(currentModel.length) : modelText
        }
      ],
      () => null
    )
    model.pushStackElement()
  } finally {
    endProgrammaticContentSync(syncKey)
  }
  for (const { editor, viewState, selections } of views) {
    if (viewState) {
      editor.restoreViewState(viewState)
    } else if (selections) {
      editor.setSelections(selections)
    }
  }
}

export function insertFinalNewlineBeforeSave(
  state: AppState,
  file: OpenFile,
  content: string,
  buffered: string,
  comparisonModelUri?: string
): string {
  const needsNewline = needsFinalNewline(content)
  const draft = state.editorDrafts[file.id]
  const cleanTransformed =
    content !== buffered &&
    draft === undefined &&
    state.openFiles.find((openFile) => openFile.id === file.id)?.isDirty === false
  if (!needsNewline && !cleanTransformed) {
    return content
  }

  const registry = editorModelRegistry.get()
  const comparison = file.comparisonView
  const modelUri = comparison ? comparisonModelUri : editorTabModelUri(state, file)
  const model = registry
    ? modelUri
      ? registry.editor.getModel(registry.Uri.parse(modelUri))
      : comparison &&
        getFileComparisonModel(
          registry,
          comparison.comparisonId,
          comparison.side,
          file.id,
          editorBufferIdOfView(state, file.id)
        )
    : undefined
  const currentModel = model && !model.isDisposed() ? model.getValue() : undefined
  // Comparison drafts include the BOM; Monaco keeps it outside the editable text.
  const hasBom =
    comparison &&
    model &&
    currentModel !== undefined &&
    model.getValueLength(undefined, true) !== currentModel.length
  const editableText = (text: string): string =>
    hasBom && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const eol = finalLineEnding(content, model?.isDisposed() ? undefined : model?.getEOL())
  const next = needsNewline ? `${content}${eol}` : content
  const divergedModel =
    model &&
    currentModel !== undefined &&
    normalizeToModelEol(editableText(content), model, currentModel) !== currentModel &&
    normalizeToModelEol(editableText(buffered), model, currentModel) !== currentModel
  if ((draft !== undefined && draft !== content) || hasPendingEditorBufferChange(state, file.id)) {
    return next
  }

  let appliedToComparison = false
  if (registry && !comparison && needsNewline && draft === content && content === buffered) {
    const recordId = editorBufferIdOfView(state, file.id)
    const siblings = editorBufferViewIds(state, recordId)
    if (siblings.length > 1) {
      for (const sibling of state.openFiles) {
        const side = sibling.comparisonView
        if (!side || side.sourceLost || !siblings.includes(sibling.id)) {
          continue
        }
        const pane = getFileComparisonModel(
          registry,
          side.comparisonId,
          side.side,
          sibling.id,
          recordId
        )
        // Save All can choose the ordinary tab for this record. Only mirror the known append.
        if (pane?.getValue(undefined, true) === content) {
          const text = pane.getValue()
          applySaveTextToModel(registry, pane, text, `${text}${eol}`, eol)
          appliedToComparison = true
        }
      }
    }
  }

  if (divergedModel && !appliedToComparison) {
    return next
  }
  if (registry && model && currentModel !== undefined && !divergedModel) {
    applySaveTextToModel(registry, model, currentModel, editableText(next), eol, modelUri)
  }

  state.setEditorDraft(file.id, next)
  state.markFileDirty(file.id, true)
  return next
}
