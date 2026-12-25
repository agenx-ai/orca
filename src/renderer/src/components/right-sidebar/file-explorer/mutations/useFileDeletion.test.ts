// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { attachEditorAutosaveController } from '@/components/editor/autosave/editor-autosave-controller'
import {
  createFakeEditorDisk,
  withLoadedBaselines
} from '@/components/editor/autosave/editor-autosave-controller-test-fixture'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../../shared/workspace/identity/floating-workspace-id'
import {
  drawTabsFromMain,
  type TabsDrawnFromMain
} from '@/store/slices/tabs/tabs-drawn-from-main.test-fixture'
import { ORCA_EDITOR_SAVE_FILE_EVENT } from '@/components/editor/autosave/editor-autosave'
import type { EditorSaveFileDetail } from '@/components/editor/autosave/editor-autosave'
import {
  clearFileExplorerUndoHistory,
  redoFileExplorer,
  undoFileExplorer
} from './fileExplorerUndoRedo'
import { compareFileExplorerNodes } from './file-explorer-file-comparison'
import { useFileDeletion } from './useFileDeletion'
import type { TreeNode } from '../tree/file-explorer-types'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeRpcClientWithLayoutApply(await importOriginal())
)
vi.mock('@/runtime/workspace-layout/frames/runtime-layout-client', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeLayoutClientWithTestFrames(await importOriginal())
)
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
}))

let mainLayout: TabsDrawnFromMain | null = null

afterEach(() => {
  mainLayout?.close()
  mainLayout = null
  clearFileExplorerUndoHistory()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.unstubAllGlobals()
})

function fileNode(name: string, isSymlink = false): TreeNode {
  return {
    name,
    path: `/repo/${name}`,
    relativePath: name,
    isDirectory: false,
    isSymlink,
    depth: 0,
    operationOwner: { kind: 'local' }
  }
}

function renderDeletionOnDisk(disk: Map<string, Buffer>): {
  closeFile: ReturnType<typeof vi.fn>
  deleteFile: (name: string, isSymlink?: boolean) => Promise<void>
  deleteBatch: (names: string[]) => Promise<void>
  startDelete: (name: string, isSymlink?: boolean) => void
  waitForDeleteEnd: () => Promise<void>
  holdNextRefresh: () => { started: Promise<void>; release: () => void }
} {
  vi.stubGlobal('api', {
    fs: {
      readFile: async ({ filePath }: { filePath: string }) => {
        const bytes = disk.get(filePath)
        if (!bytes) {
          throw new Error(`ENOENT: no such file or directory, open '${filePath}'`)
        }
        return { content: bytes.toString('utf-8'), isBinary: false }
      },
      writeFile: async ({ filePath, content }: { filePath: string; content: string }) => {
        disk.set(filePath, Buffer.from(content))
        return { ok: true }
      },
      deletePath: async ({ targetPath }: { targetPath: string }) => {
        disk.delete(targetPath)
      }
    }
  })
  const closeFile = vi.fn()
  const setSelectedPaths = vi.fn()
  let heldRefresh: { started: () => void; released: Promise<void> } | null = null
  const holdNextRefresh = (): { started: Promise<void>; release: () => void } => {
    const started = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    heldRefresh = { started: started.resolve, released: released.promise }
    return { started: started.promise, release: released.resolve }
  }
  const refreshDir = async (): Promise<void> => {
    const hold = heldRefresh
    heldRefresh = null
    if (hold) {
      hold.started()
      await hold.released
    }
  }
  const { result } = renderHook(() =>
    useFileDeletion({
      activeWorktreeId: FLOATING_TERMINAL_WORKTREE_ID,
      openFiles: [],
      closeFile,
      refreshDir,
      setSelectedPaths,
      isWindows: false
    })
  )
  const startDelete = (name: string, isSymlink = false): void => {
    setSelectedPaths.mockClear()
    result.current.requestDelete(fileNode(name, isSymlink))
  }
  const waitForDeleteEnd = (): Promise<void> =>
    vi.waitFor(() => expect(setSelectedPaths).toHaveBeenLastCalledWith(new Set()))
  const deleteFile = async (name: string, isSymlink = false): Promise<void> => {
    await act(async () => {
      startDelete(name, isSymlink)
      await waitForDeleteEnd()
    })
  }
  const deleteBatch = async (names: string[]): Promise<void> => {
    await act(async () => {
      setSelectedPaths.mockClear()
      result.current.requestDeleteAll(names.map((name) => fileNode(name)))
      await waitForDeleteEnd()
    })
  }
  return {
    closeFile,
    deleteFile,
    deleteBatch,
    startDelete,
    waitForDeleteEnd,
    holdNextRefresh
  }
}

it('undoes a delete only when the file text can be written back as the same entry', async () => {
  const disk = new Map([
    ['/repo/latin1.txt', Buffer.from('café\n', 'latin1')],
    ['/repo/utf8.txt', Buffer.from('café\n')],
    // A link reads as its target's text.
    ['/repo/link.md', Buffer.from('# rules\n')]
  ])
  const { deleteFile } = renderDeletionOnDisk(disk)

  await deleteFile('latin1.txt')
  await undoFileExplorer()
  expect(disk.has('/repo/latin1.txt')).toBe(false)

  await deleteFile('utf8.txt')
  await undoFileExplorer()
  expect(disk.get('/repo/utf8.txt')?.toString('hex')).toBe('636166c3a90a')

  await deleteFile('link.md', true)
  await undoFileExplorer()
  expect(disk.has('/repo/link.md')).toBe(false)
})

it('redoes a delete only while the file and its open tab hold the text Undo restored', async () => {
  const disk = new Map([['/repo/notes.md', Buffer.from('first\n')]])
  const { closeFile, deleteFile } = renderDeletionOnDisk(disk)
  await deleteFile('notes.md')
  await undoFileExplorer()

  mainLayout = await drawTabsFromMain(useAppStore)
  const store = useAppStore.getState()
  store.openFile({
    filePath: '/repo/notes.md',
    relativePath: 'notes.md',
    worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
    language: 'markdown',
    mode: 'edit'
  })
  await mainLayout.settle()
  const tabId = useAppStore.getState().openFiles[0].id
  await expect(redoFileExplorer()).resolves.toBe(true)
  expect(disk.has('/repo/notes.md')).toBe(false)
  expect(closeFile).toHaveBeenCalledWith(tabId)

  await undoFileExplorer()
  disk.set('/repo/notes.md', Buffer.from('first\nsaved after undo\n'))
  await expect(redoFileExplorer()).rejects.toThrow()
  expect(disk.get('/repo/notes.md')?.toString()).toBe('first\nsaved after undo\n')

  await deleteFile('notes.md')
  await undoFileExplorer()
  store.setEditorDraft(tabId, 'first\ntyped after undo\n')
  store.markFileDirty(tabId, true)
  const saveTab = (event: Event): void => {
    if (!(event instanceof CustomEvent)) {
      return
    }
    const detail: EditorSaveFileDetail = event.detail
    detail.claim()
    disk.set('/repo/notes.md', Buffer.from(useAppStore.getState().editorDrafts[detail.fileId]))
    detail.resolve()
  }
  window.addEventListener(ORCA_EDITOR_SAVE_FILE_EVENT, saveTab)
  try {
    await expect(redoFileExplorer()).rejects.toThrow()
  } finally {
    window.removeEventListener(ORCA_EDITOR_SAVE_FILE_EVENT, saveTab)
  }
  expect(disk.get('/repo/notes.md')?.toString()).toBe('first\ntyped after undo\n')
  expect(closeFile).toHaveBeenCalledTimes(1)
})

it('keeps a batch text delete undoable while its unrestorable delete protects older history', async () => {
  const disk = new Map([
    ['/repo/older.txt', Buffer.from('older\n')],
    ['/repo/x.txt', Buffer.from('x\n')],
    ['/repo/latin1.bin', Buffer.from('café\n', 'latin1')]
  ])
  const { deleteFile, deleteBatch } = renderDeletionOnDisk(disk)

  await deleteFile('older.txt')
  await deleteBatch(['x.txt', 'latin1.bin'])
  expect(disk.has('/repo/latin1.bin')).toBe(false)
  await expect(undoFileExplorer()).resolves.toBe(true)
  expect(disk.get('/repo/x.txt')?.toString()).toBe('x\n')
  await expect(undoFileExplorer()).resolves.toBe(false)
  expect(disk.has('/repo/older.txt')).toBe(false)
})

it('does not let Undo during the refresh after an unrestorable delete revert an older change', async () => {
  const disk = new Map([
    ['/repo/older.txt', Buffer.from('older\n')],
    // A link reads as its target's text, so its delete records no undo entry.
    ['/repo/link.md', Buffer.from('# rules\n')]
  ])
  const { deleteFile, startDelete, waitForDeleteEnd, holdNextRefresh } = renderDeletionOnDisk(disk)
  await deleteFile('older.txt')

  const refresh = holdNextRefresh()
  await act(async () => {
    startDelete('link.md', true)
    await refresh.started
    await expect(undoFileExplorer()).resolves.toBe(false)
    expect(disk.has('/repo/older.txt')).toBe(false)
    refresh.release()
    await waitForDeleteEnd()
  })
})

it.each([false, true])(
  'restores the draft of a deleted comparison source (ordinary tab open: %s)',
  async (hasOrdinaryTab) => {
    const path = '/repo/right.txt'
    const worktreeId = 'folder:folder-1'
    const disk = createFakeEditorDisk({ '/repo/left.txt': 'left', [path]: 'old text' })
    vi.stubGlobal('api', {
      fs: {
        ...disk.fs,
        readFile: async ({ filePath }: { filePath: string }) => ({
          content: disk.files.get(filePath)!,
          isBinary: false
        })
      }
    })
    useAppStore.setState({
      activeWorktreeId: worktreeId,
      activeWorkspaceExecutionHostId: 'local',
      folderWorkspaces: [makeFolderWorkspace({ folderPath: '/repo', executionHostId: 'local' })]
    })
    const node = (name: string): TreeNode => ({
      name,
      path: `/repo/${name}`,
      relativePath: name,
      isDirectory: false,
      depth: 0,
      operationOwner: { kind: 'local' }
    })
    const right = node('right.txt')
    mainLayout = await drawTabsFromMain(useAppStore)
    await compareFileExplorerNodes({
      files: [node('left.txt'), right],
      worktreeId,
      statPath: async () => ({ isDirectory: false }),
      markPathAsDirectory: () => {}
    })
    const { openFile, closeFile, setEditorDraft, markFileDirty } = useAppStore.getState()
    const openedOrdinary = hasOrdinaryTab
      ? openFile({
          filePath: path,
          relativePath: right.name,
          worktreeId,
          mode: 'edit',
          language: 'plaintext'
        })
      : null
    await mainLayout.settle()
    if (openedOrdinary !== null && typeof openedOrdinary !== 'string') {
      throw new Error('Expected synchronous openFile id')
    }
    const ordinaryId: string | null = openedOrdinary
    const { openFiles } = useAppStore.getState()
    const leftSide = openFiles.find((file) => file.comparisonView?.side === 'left')!
    const side = openFiles.find((file) => file.comparisonView?.side === 'right')!
    const comparisonId = side.comparisonView!.comparisonId
    const drawnTabFileIds = (): string[] =>
      (useAppStore.getState().unifiedTabsByWorktree[worktreeId] ?? []).map((tab) => tab.entityId)
    expect(drawnTabFileIds()).toContain(comparisonId)
    if (ordinaryId) {
      expect(drawnTabFileIds()).toContain(ordinaryId)
    }
    withLoadedBaselines(useAppStore, disk)
    setEditorDraft(leftSide.id, 'left draft')
    markFileDirty(leftSide.id, true)
    setEditorDraft(side.id, 'comparison draft')
    markFileDirty(side.id, true)
    if (ordinaryId) {
      expect(useAppStore.getState().editorDrafts[ordinaryId]).toBe('comparison draft')
    }
    const setSelectedPaths = vi.fn()
    const detach = attachEditorAutosaveController(useAppStore)
    try {
      const { result } = renderHook(() =>
        useFileDeletion({
          activeWorktreeId: worktreeId,
          openFiles: useAppStore.getState().openFiles,
          closeFile,
          refreshDir: async () => {},
          setSelectedPaths,
          isWindows: false
        })
      )
      await act(async () => {
        result.current.requestDelete(right)
        await vi.waitFor(() => expect(setSelectedPaths).toHaveBeenLastCalledWith(new Set()))
      })
      await mainLayout.settle()
      expect(disk.files.has(path)).toBe(false)
      const remainingIds = useAppStore.getState().openFiles.map((file) => file.id)
      expect(remainingIds).toContain(side.id)
      expect(remainingIds).toContain(comparisonId)
      expect(drawnTabFileIds()).toContain(comparisonId)
      if (ordinaryId) {
        expect(remainingIds).not.toContain(ordinaryId)
        expect(drawnTabFileIds()).not.toContain(ordinaryId)
      }

      await undoFileExplorer()
      expect(disk.files.get(path)).toBe('comparison draft')
      expect(useAppStore.getState().editorDrafts[leftSide.id]).toBe('left draft')
      // One save before deletion and one write to restore the snapshot.
      expect(disk.fs.writeFile).toHaveBeenCalledTimes(2)
    } finally {
      detach()
    }
  }
)
