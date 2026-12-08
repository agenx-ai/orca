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
import type { TreeNode } from '../tree/file-explorer-types'
import { compareFileExplorerNodes } from './file-explorer-file-comparison'
import { clearFileExplorerUndoHistory, undoFileExplorer } from './fileExplorerUndoRedo'
import { useFileDeletion } from './useFileDeletion'

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
}))

afterEach(() => {
  clearFileExplorerUndoHistory()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.unstubAllGlobals()
})

it('undoes a delete only when the file text was read without loss', async () => {
  const disk = new Map([
    ['/repo/latin1.txt', Buffer.from('café\n', 'latin1')],
    ['/repo/utf8.txt', Buffer.from('café\n')]
  ])
  vi.stubGlobal('api', {
    fs: {
      readFile: async ({ filePath }: { filePath: string }) => ({
        content: disk.get(filePath)!.toString('utf-8'),
        isBinary: false
      }),
      writeFile: async ({ filePath, content }: { filePath: string; content: string }) => {
        disk.set(filePath, Buffer.from(content))
        return { ok: true }
      },
      deletePath: async ({ targetPath }: { targetPath: string }) => {
        disk.delete(targetPath)
      }
    }
  })
  const setSelectedPaths = vi.fn()
  const { result } = renderHook(() =>
    useFileDeletion({
      activeWorktreeId: FLOATING_TERMINAL_WORKTREE_ID,
      openFiles: [],
      closeFile: () => {},
      refreshDir: async () => {},
      setSelectedPaths,
      isWindows: false
    })
  )
  const deleteFile = async (name: string): Promise<void> => {
    setSelectedPaths.mockClear()
    await act(async () => {
      result.current.requestDelete({
        name,
        path: `/repo/${name}`,
        relativePath: name,
        isDirectory: false,
        depth: 0,
        operationOwner: { kind: 'local' }
      })
      await vi.waitFor(() => expect(setSelectedPaths).toHaveBeenLastCalledWith(new Set()))
    })
  }

  await deleteFile('latin1.txt')
  await undoFileExplorer()
  expect(disk.has('/repo/latin1.txt')).toBe(false)

  await deleteFile('utf8.txt')
  await undoFileExplorer()
  expect(disk.get('/repo/utf8.txt')?.toString('hex')).toBe('636166c3a90a')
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
    await compareFileExplorerNodes({
      files: [node('left.txt'), right],
      worktreeId,
      statPath: async () => ({ isDirectory: false }),
      markPathAsDirectory: () => {}
    })
    const { openFile, closeFile, setEditorDraft, markFileDirty } = useAppStore.getState()
    const side = useAppStore
      .getState()
      .openFiles.find((file) => file.comparisonView?.side === 'right')!
    const ordinaryId = hasOrdinaryTab
      ? openFile({
          filePath: path,
          relativePath: right.name,
          worktreeId,
          mode: 'edit',
          language: 'plaintext'
        })
      : null
    withLoadedBaselines(useAppStore, disk)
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
      expect(disk.files.has(path)).toBe(false)
      const remainingIds = useAppStore.getState().openFiles.map((file) => file.id)
      expect(remainingIds).toContain(side.id)
      expect(remainingIds).toContain(side.comparisonView!.comparisonId)
      if (ordinaryId) {
        expect(remainingIds).not.toContain(ordinaryId)
      }

      await undoFileExplorer()
      expect(disk.files.get(path)).toBe('comparison draft')
      // One save before deletion and one write to restore the snapshot.
      expect(disk.fs.writeFile).toHaveBeenCalledTimes(2)
    } finally {
      detach()
    }
  }
)
