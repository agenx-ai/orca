import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureEditorFileOperationProvenance } from '@/lib/editor/file-operations/editor-file-operation-provenance'
import { ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT, requestEditorFileSave } from './editor-autosave'
import { attachEditorAutosaveController } from './editor-autosave-controller'
import {
  __clearSelfWriteRegistryForTests,
  recordSelfWrite
} from '../external-changes/editor-self-write-registry'
import {
  createEditorStore,
  createFakeEditorDisk,
  stubEditorWindow,
  stubEditorWindowWithDisk,
  withLoadedBaselines
} from './editor-autosave-controller-test-fixture'
import { getDiskBaselineSignature } from '../../../../../shared/file-write/disk-baseline-signature'
import {
  ORCA_EDITOR_SAVE_DIRTY_FILES_EVENT,
  type EditorSaveDirtyFilesDetail
} from '../../../../../shared/editor/saving/editor-save-events'
import {
  ORCA_EDITOR_SAVE_UNTITLED_EVENT,
  type EditorSaveUntitledDetail
} from '../panel/untitled-rename/untitled-file-rename-request'

const mocks = vi.hoisted(() => ({
  getConnectionIdForFile: vi.fn()
}))

vi.mock('@/lib/workspace/ownership/connection-context', () => ({
  getConnectionIdForFile: mocks.getConnectionIdForFile
}))

function syncOpenId(opened: string | Promise<string | undefined>): string {
  if (typeof opened !== 'string') {
    throw new Error('Expected synchronous openFile id')
  }
  return opened
}

function openDirtyFile(store: ReturnType<typeof createEditorStore>, draft = 'unsaved edit'): void {
  store.getState().openFile({
    filePath: '/repo/file.ts',
    relativePath: 'file.ts',
    worktreeId: 'wt-1',
    language: 'typescript',
    mode: 'edit'
  })
  store.getState().setEditorDraft('/repo/file.ts', draft)
  store.getState().markFileDirty('/repo/file.ts', true)
}

function dispatchExternalChange(): void {
  window.dispatchEvent(
    new CustomEvent(ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT, {
      detail: { worktreeId: 'wt-1', worktreePath: '/repo', relativePath: 'file.ts' }
    })
  )
}

function saveAll(interactive: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    window.dispatchEvent(
      new CustomEvent<EditorSaveDirtyFilesDetail>(ORCA_EDITOR_SAVE_DIRTY_FILES_EVENT, {
        detail: {
          interactive,
          claim: () => {},
          resolve,
          reject: (message) => reject(new Error(message))
        }
      })
    )
  })
}

describe('editor autosave changed-on-disk conflict flow', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.getConnectionIdForFile.mockReset()
    mocks.getConnectionIdForFile.mockReturnValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    __clearSelfWriteRegistryForTests()
  })

  it('does not backstop-mark a dirty tab for the echo of its own save', () => {
    stubEditorWindow()
    const store = createEditorStore()
    openDirtyFile(store, 'typed during save')
    // Combined-diff notifications bypass watcher echo checks; a fresh self-write stamp identifies the controller’s own save.
    recordSelfWrite('/repo/file.ts', 'orca save')

    const cleanup = attachEditorAutosaveController(withLoadedBaselines(store))
    try {
      dispatchExternalChange()

      const file = store.getState().openFiles[0]
      expect(file?.externalMutation).toBeUndefined()
      expect(file?.isDirty).toBe(true)
      expect(store.getState().editorDrafts['/repo/file.ts']).toBe('typed during save')
    } finally {
      cleanup()
    }
  })

  it('saves independent paths without choosing either of two drafts of the same file', async () => {
    const path = '/repo/file.ts'
    const otherPath = '/repo/other.ts'
    const disk = stubEditorWindowWithDisk(createFakeEditorDisk({ [path]: 'base', [otherPath]: '' }))
    const store = createEditorStore()
    openDirtyFile(store, 'editor draft')
    const state = store.getState()
    state.openDiff('wt-1', path, 'file.ts', 'typescript', false)
    const diffId = store.getState().openFiles.find((file) => file.mode === 'diff')!.id
    const otherId = syncOpenId(
      state.openFile({
        ...state.openFiles[0],
        filePath: otherPath,
        relativePath: 'other.ts'
      })
    )
    for (const [id, text] of [
      [diffId, 'diff draft'],
      [otherId, 'write me']
    ]) {
      state.setEditorDraft(id, text)
      state.markFileDirty(id, true)
    }
    const cleanup = attachEditorAutosaveController(withLoadedBaselines(store, disk))
    try {
      await expect(saveAll(false)).rejects.toThrow()
      expect(disk.files.get(otherPath)).toBe('')
      await expect(saveAll(true)).rejects.toThrow()
      expect(disk.files.get(path)).toBe('base')
      expect(disk.files.get(otherPath)).toBe('write me')
      expect(store.getState().editorDrafts[path]).toBe('editor draft')
      expect(store.getState().editorDrafts[diffId]).toBe('diff draft')
    } finally {
      cleanup()
    }
  })

  it('writes a path shared by multiple comparisons and an ordinary tab only once during Save All', async () => {
    const path = '/repo/file.ts'
    const secondPath = '/repo/second.ts'
    const thirdPath = '/repo/third.ts'
    const disk = stubEditorWindowWithDisk(
      createFakeEditorDisk({
        [path]: 'base',
        [secondPath]: 'second base',
        [thirdPath]: 'third base'
      })
    )
    const store = createEditorStore()
    const state = store.getState()
    const operationProvenance = captureEditorFileOperationProvenance(state, 'wt-1', null, true)
    const left = {
      filePath: path,
      relativePath: 'file.ts',
      worktreeId: 'wt-1',
      language: 'typescript',
      runtimeEnvironmentId: null,
      operationProvenance
    }
    const ordinary = syncOpenId(state.openFile({ ...left, mode: 'edit' }))
    const secondSide = { ...left, filePath: secondPath, relativePath: 'second.ts' }
    const thirdSide = { ...left, filePath: thirdPath, relativePath: 'third.ts' }
    state.openFile({
      ...left,
      mode: 'diff',
      fileComparison: { left, right: secondSide }
    })
    state.openFile({
      ...left,
      mode: 'diff',
      fileComparison: { left, right: thirdSide }
    })
    state.setLastKnownDiskSignature(ordinary, getDiskBaselineSignature('base'))
    state.setEditorDraft(ordinary, 'shared draft')
    state.markFileDirty(ordinary, true)
    const cleanup = attachEditorAutosaveController(withLoadedBaselines(store, disk))
    try {
      await saveAll(true)
      expect(disk.files.get(path)).toBe('shared draft')
      const writes = disk.fs.writeFile.mock.calls.map(([request]) => request.filePath)
      expect(writes.filter((filePath) => filePath === path)).toHaveLength(1)
      expect(store.getState().openFiles.find((file) => file.id === ordinary)?.isDirty).toBe(false)
    } finally {
      cleanup()
    }
  })

  it('saves a replacement file without writing the orphaned comparison draft', async () => {
    const path = '/repo/file.ts'
    const disk = stubEditorWindowWithDisk(createFakeEditorDisk({ [path]: 'base' }))
    const store = createEditorStore()
    openDirtyFile(store, 'old draft')
    const file = store.getState().openFiles[0]
    store.setState({ openFiles: [{ ...file, comparisonSourceLost: 'lost-view' }] })
    const state = store.getState()
    const replacement = syncOpenId(state.openFile(file))
    state.setEditorDraft(replacement, 'new draft')
    state.markFileDirty(replacement, true)
    const cleanup = attachEditorAutosaveController(withLoadedBaselines(store, disk))
    try {
      await expect(saveAll(true)).rejects.toThrow()
      expect(disk.files.get(path)).toBe('new draft')
      expect(store.getState().editorDrafts[path]).toBe('old draft')
    } finally {
      cleanup()
    }
  })

  it('keeps a cancelled untitled draft off disk while saving the other dirty file', async () => {
    const path = '/repo/untitled.md'
    const otherPath = '/repo/file.ts'
    const disk = stubEditorWindowWithDisk(createFakeEditorDisk({ [path]: '', [otherPath]: '' }))
    const store = createEditorStore()
    const state = store.getState()
    const id = syncOpenId(
      state.openFile({
        filePath: path,
        relativePath: 'untitled.md',
        worktreeId: 'wt-1',
        language: 'markdown',
        mode: 'edit',
        isUntitled: true
      })
    )
    state.setEditorDraft(id, '# Keep this draft')
    state.markFileDirty(id, true)
    openDirtyFile(store, 'save this file')
    const cancelNaming = (event: Event): void => {
      if (!(event instanceof CustomEvent)) {
        return
      }
      event.preventDefault()
      const { resolve }: EditorSaveUntitledDetail = event.detail
      resolve(false)
    }
    window.addEventListener(ORCA_EDITOR_SAVE_UNTITLED_EVENT, cancelNaming)
    const cleanup = attachEditorAutosaveController(withLoadedBaselines(store, disk))
    try {
      await expect(saveAll(true)).rejects.toThrow('Save All: 1 of 2 editors saved.')
      await vi.advanceTimersByTimeAsync(1500)
      expect(disk.files.get(path)).toBe('')
      expect(store.getState().editorDrafts[id]).toBe('# Keep this draft')
      expect(store.getState().openFiles.find((file) => file.id === id)).toMatchObject({
        isDirty: true,
        isUntitled: true
      })
      expect(disk.files.get(otherPath)).toBe('save this file')
    } finally {
      window.removeEventListener(ORCA_EDITOR_SAVE_UNTITLED_EVENT, cancelNaming)
      cleanup()
    }
  })

  it('rejects interactive Save All when an individual save is refused', async () => {
    const disk = stubEditorWindowWithDisk(createFakeEditorDisk({ '/repo/file.ts': 'changed' }))
    const store = createEditorStore()
    openDirtyFile(store)
    store.getState().setLastKnownDiskSignature('/repo/file.ts', getDiskBaselineSignature('base'))
    const cleanup = attachEditorAutosaveController(store)
    try {
      await expect(saveAll(true)).rejects.toThrow()
      expect(disk.files.get('/repo/file.ts')).toBe('changed')
      expect(store.getState().editorDrafts['/repo/file.ts']).toBe('unsaved edit')
    } finally {
      cleanup()
    }
  })

  // A custom editor's Cmd+S reaches this same explicit save after flushing its frame.
  it('refuses an explicit save while the banner shows, keeping the edits and the disk', async () => {
    const fakeDisk = stubEditorWindowWithDisk(
      createFakeEditorDisk({ '/repo/file.ts': 'agent write' })
    )
    const store = createEditorStore()
    openDirtyFile(store, 'user stroke')
    store.getState().setLastKnownDiskSignature('/repo/file.ts', getDiskBaselineSignature('base'))
    store.getState().setExternalMutation('/repo/file.ts', 'changed')
    const cleanup = attachEditorAutosaveController(store)
    try {
      await expect(requestEditorFileSave({ fileId: '/repo/file.ts' })).rejects.toThrow(
        'changed on disk'
      )
      expect(fakeDisk.files.get('/repo/file.ts')).toBe('agent write')
      expect(store.getState().editorDrafts['/repo/file.ts']).toBe('user stroke')
      expect(store.getState().openFiles[0]).toMatchObject({
        isDirty: true,
        externalMutation: 'changed'
      })
    } finally {
      cleanup()
    }
  })
})
