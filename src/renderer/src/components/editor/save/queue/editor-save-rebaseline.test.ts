import { afterEach, expect, it, vi } from 'vitest'
import { createEditorStore } from '../../autosave/editor-autosave-controller-test-fixture'
import { createEditorSaveQueue } from './editor-save-queue'
import { clearEditorDraftForBaselineReturn } from './editor-save-rebaseline'
import { GUARDED_PATH, openGuardedFile, stubGuardedDisk } from './editor-save-guarded-disk-fixture'
import { __clearSelfWriteRegistryForTests } from '../../external-changes/editor-self-write-registry'
import { getDiskBaselineSignature } from '../../../../../../shared/file-write/disk-baseline-signature'

vi.mock('@/lib/workspace/ownership/connection-context', () => ({
  getConnectionIdForFile: () => undefined
}))

afterEach(() => {
  vi.unstubAllGlobals()
  __clearSelfWriteRegistryForTests()
})

it('keeps an undo to the old baseline in both shared views when the in-flight save lands', async () => {
  const started = Promise.withResolvers<void>()
  const receipt = Promise.withResolvers<void>()
  const disk = stubGuardedDisk({ [GUARDED_PATH]: 'old text' }, () => {
    started.resolve()
    return receipt.promise
  })
  const store = createEditorStore()
  const regularId = openGuardedFile(store, { baseline: 'old text', draft: 'saved text' })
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
  const comparisonView = store
    .getState()
    .openFiles.find(
      (file) =>
        file.comparisonView?.comparisonId === comparisonId && file.comparisonView.side === 'left'
    )!
  const queue = createEditorSaveQueue(store)
  const save = queue.queueSave(comparisonView, 'saved text')
  try {
    await Promise.race([
      started.promise,
      save.then((result) => {
        throw new Error(`Save finished before reaching disk: ${result}`)
      })
    ])
    const state = store.getState()
    state.markFileDirty(regularId, false)
    clearEditorDraftForBaselineReturn(store.getState(), regularId, 'old text')
    expect(store.getState().editorDrafts[comparisonView.id]).toBeUndefined()

    receipt.resolve()
    await expect(save).resolves.toBe('written')
    expect(disk.files.get(GUARDED_PATH)).toBe('saved text')
    for (const id of [regularId, comparisonView.id]) {
      expect(store.getState().editorDrafts[id]).toBe('old text')
      expect(store.getState().openFiles.find((file) => file.id === id)).toMatchObject({
        isDirty: true,
        lastKnownDiskSignature: getDiskBaselineSignature('saved text')
      })
    }
  } finally {
    receipt.resolve()
    queue.dispose()
  }
})
