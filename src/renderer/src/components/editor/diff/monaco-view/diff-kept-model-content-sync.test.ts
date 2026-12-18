// @vitest-environment happy-dom
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import { expect, it, vi } from 'vitest'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import { editorBufferIdOfView } from '@/store/slices/editor/buffers/editor-buffer-views'
import { requestEditorFileSave } from '../../autosave/editor-autosave'
import { attachEditorAutosaveController } from '../../autosave/editor-autosave-controller'
import { createEditorStore } from '../../autosave/editor-autosave-controller-test-fixture'
import { editorTabModelUri } from '../../save/queue/editor-save-disk-precondition'
import {
  GUARDED_PATH,
  openGuardedFile,
  stubGuardedDisk
} from '../../save/queue/editor-save-guarded-disk-fixture'
import { syncComparisonDiffText } from './diff-kept-model-content-sync'
import {
  forgetDiffViewerModelPaths,
  getDiffViewerMonacoModelPaths,
  getFileComparisonPaneModelKey,
  rememberDiffViewerModelPaths
} from './diff-monaco-model-disposal'

it('preserves local undo but cannot undo a later shared-buffer snapshot', async () => {
  const model = monaco.editor.createModel('', 'plaintext')
  const pane = { getModel: () => model, saveViewState: () => null, restoreViewState: () => {} }
  const type = (text: string) => {
    model.pushStackElement()
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null)
    model.pushStackElement()
  }
  const bom = String.fromCharCode(0xfeff)
  try {
    syncComparisonDiffText(pane, `${bom}original\r\ntext`)
    type('typed\ntext')
    expect(model.getValue(undefined, true)).toBe(`${bom}typed\r\ntext`)
    syncComparisonDiffText(pane, `${bom}typed\r\ntext`)
    await model.undo()
    expect(model.getValue(undefined, true)).toBe(`${bom}original\r\ntext`)

    type('local\ntext')
    syncComparisonDiffText(pane, `${bom}shared\ntext`)
    await model.undo()
    expect(model.getValue(undefined, true)).toBe(`${bom}shared\ntext`)
    expect(model.canUndo()).toBe(false)
  } finally {
    model.dispose()
  }
})

it.each(['direct pane', 'retained pane', 'ordinary writer'])(
  'keeps two undo steps after saving through the %s',
  async (origin) => {
    const initial = `${String.fromCharCode(0xfeff)}first\r\nsecond`
    const edited = `${initial} edit`
    const saved = `${edited}\r\n`
    const disk = stubGuardedDisk({ [GUARDED_PATH]: initial })
    const store = createEditorStore()
    store.setState({ settings: { ...store.getState().settings!, editorInsertFinalNewline: true } })
    openGuardedFile(store, { baseline: initial, draft: edited })
    const file = store.getState().openFiles[0]
    const left = {
      ...file,
      runtimeEnvironmentId: null,
      operationProvenance: file.operationProvenance!
    }
    const right = { ...left, filePath: '/repo/right.ts', relativePath: 'right.ts' }
    const comparisonId = store.getState().openFile({
      ...right,
      mode: 'diff',
      fileComparison: { left, right }
    })
    if (typeof comparisonId !== 'string') {
      throw new Error('Expected synchronous openFile id')
    }
    const { id } = store
      .getState()
      .openFiles.find(
        ({ comparisonView }) =>
          comparisonView?.comparisonId === comparisonId && comparisonView.side === 'left'
      )!
    const recordId = editorBufferIdOfView(store.getState(), id)
    const paths = getDiffViewerMonacoModelPaths({
      modelKey: comparisonId,
      originalModelKey: getFileComparisonPaneModelKey(comparisonId, 'left', id, recordId),
      generationSuffix: ''
    })
    const model = monaco.editor.createModel(
      '',
      'plaintext',
      monaco.Uri.parse(paths.originalModelPath)
    )
    const ordinaryModel =
      origin === 'ordinary writer'
        ? monaco.editor.createModel(
            initial,
            'plaintext',
            monaco.Uri.parse(editorTabModelUri(store.getState(), file, monaco.Uri))
          )
        : undefined
    if (origin !== 'direct pane') {
      rememberDiffViewerModelPaths(comparisonId, comparisonId, paths)
    }
    if (origin === 'ordinary writer') {
      vi.spyOn(model, 'isAttachedToEditor').mockReturnValue(true)
    }
    const pane = { getModel: () => model, saveViewState: () => null, restoreViewState: () => {} }
    const unregister = editorModelRegistry.register(monaco)
    const dispose = attachEditorAutosaveController(store)
    try {
      syncComparisonDiffText(pane, initial)
      const end = model.getFullModelRange().getEndPosition()
      model.pushEditOperations(
        [],
        [{ range: monaco.Range.fromPositions(end), text: ' edit' }],
        () => null
      )
      expect(model.getValue(undefined, true)).toBe(edited)

      await requestEditorFileSave(
        origin === 'direct pane'
          ? { fileId: id, comparisonModelUri: model.uri.toString() }
          : { fileId: origin === 'ordinary writer' ? file.id : id }
      )
      expect(disk.files.get(GUARDED_PATH)).toBe(saved)
      expect(store.getState().editorDrafts[id]).toBeUndefined()
      if (ordinaryModel) {
        expect(ordinaryModel.getValue(undefined, true)).toBe(initial)
      }
      syncComparisonDiffText(pane, saved)
      await model.undo()
      expect(model.getValue(undefined, true)).toBe(edited)
      await model.undo()
      expect(model.getValue(undefined, true)).toBe(initial)
    } finally {
      dispose()
      unregister()
      forgetDiffViewerModelPaths(comparisonId)
      model.dispose()
      ordinaryModel?.dispose()
      vi.unstubAllGlobals()
    }
  }
)
