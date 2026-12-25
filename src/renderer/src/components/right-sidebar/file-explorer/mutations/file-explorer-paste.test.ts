// @vitest-environment happy-dom
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import type { TreeNode } from '../tree/file-explorer-types'
import { pasteFileExplorerCopies } from './file-explorer-paste'
import {
  clearFileExplorerUndoHistory,
  fileExplorerHasRedo,
  fileExplorerHasUndo,
  redoFileExplorer,
  undoFileExplorer
} from './fileExplorerUndoRedo'

const WORKTREE_ID = 'folder:folder-1'
const initialStoreState = useAppStore.getInitialState()

function fileNode(path: string, name: string): TreeNode {
  return {
    name,
    path,
    relativePath: name,
    isDirectory: false,
    isSymlink: false,
    depth: 0,
    operationOwner: { kind: 'local' }
  }
}

describe('paste a batch of file copies', () => {
  const tempRoots: string[] = []

  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    clearFileExplorerUndoHistory()
  })

  afterEach(() => {
    useAppStore.setState(initialStoreState, true)
    clearFileExplorerUndoHistory()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    for (const tempRoot of tempRoots.splice(0)) {
      rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('keeps the batch undoable after a cancelled confirmation, removes only copies on confirm, and redoes them', async () => {
    const tempRoot = mkdtempSync(join(resolve(process.env.TMPDIR ?? '.tmp'), 'paste-batch-'))
    tempRoots.push(tempRoot)
    const repoPath = join(tempRoot, 'repo')
    mkdirSync(repoPath, { recursive: true })
    const aPath = join(repoPath, 'a.txt')
    const bPath = join(repoPath, 'b.txt')
    const keepPath = join(repoPath, 'keep.txt')
    writeFileSync(aPath, 'alpha')
    writeFileSync(bPath, 'beta')
    writeFileSync(keepPath, 'keep')

    useAppStore.setState({
      settings: getDefaultSettings('/fixture-home'),
      folderWorkspaces: [makeFolderWorkspace({ folderPath: repoPath, executionHostId: 'local' })],
      activeWorktreeId: WORKTREE_ID,
      activeWorkspaceExecutionHostId: 'local'
    })
    vi.stubGlobal('api', {
      fs: {
        pathExists: vi.fn(async ({ filePath }: { filePath: string }) => existsSync(filePath)),
        copy: vi.fn(
          async ({
            sourcePath,
            destinationPath
          }: {
            sourcePath: string
            destinationPath: string
          }) => {
            copyFileSync(sourcePath, destinationPath)
          }
        ),
        createDir: vi.fn(async ({ dirPath }: { dirPath: string }) => {
          mkdirSync(dirPath, { recursive: true })
        }),
        deletePath: vi.fn(
          async ({ targetPath, recursive }: { targetPath: string; recursive?: boolean }) => {
            rmSync(targetPath, { recursive: Boolean(recursive), force: true })
          }
        )
      }
    })

    let acceptUndo = false
    const confirm = vi.fn(async () => acceptUndo)
    const refreshDir = vi.fn(async () => {})
    const listDir = vi.fn(async () => [])

    await pasteFileExplorerCopies({
      worktreeId: WORKTREE_ID,
      worktreePath: repoPath,
      targets: [
        { source: fileNode(aPath, 'a.txt'), destDir: repoPath },
        { source: fileNode(bPath, 'b.txt'), destDir: repoPath }
      ],
      refreshDir,
      listDir,
      confirm
    })

    const aCopyPath = join(repoPath, 'a copy.txt')
    const bCopyPath = join(repoPath, 'b copy.txt')
    expect(readFileSync(aPath, 'utf-8')).toBe('alpha')
    expect(readFileSync(bPath, 'utf-8')).toBe('beta')
    expect(readFileSync(aCopyPath, 'utf-8')).toBe('alpha')
    expect(readFileSync(bCopyPath, 'utf-8')).toBe('beta')
    expect(fileExplorerHasUndo()).toBe(true)
    expect(fileExplorerHasRedo()).toBe(false)

    // Cancelling the undo confirmation leaves every file alone and keeps the step retryable.
    await expect(undoFileExplorer()).resolves.toBe(false)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Undo Paste' }))
    expect(existsSync(aCopyPath)).toBe(true)
    expect(existsSync(bCopyPath)).toBe(true)
    expect(readFileSync(aPath, 'utf-8')).toBe('alpha')
    expect(readFileSync(bPath, 'utf-8')).toBe('beta')
    expect(readFileSync(keepPath, 'utf-8')).toBe('keep')
    expect(fileExplorerHasUndo()).toBe(true)
    expect(fileExplorerHasRedo()).toBe(false)

    // Confirming removes only the two pasted copies; originals and unrelated files remain.
    acceptUndo = true
    await expect(undoFileExplorer()).resolves.toBe(true)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(existsSync(aCopyPath)).toBe(false)
    expect(existsSync(bCopyPath)).toBe(false)
    expect(readFileSync(aPath, 'utf-8')).toBe('alpha')
    expect(readFileSync(bPath, 'utf-8')).toBe('beta')
    expect(readFileSync(keepPath, 'utf-8')).toBe('keep')
    expect(fileExplorerHasUndo()).toBe(false)
    expect(fileExplorerHasRedo()).toBe(true)
    expect(refreshDir).toHaveBeenCalledWith(repoPath)

    // Redo recreates the same batch copies without touching the originals.
    await expect(redoFileExplorer()).resolves.toBe(true)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(readFileSync(aCopyPath, 'utf-8')).toBe('alpha')
    expect(readFileSync(bCopyPath, 'utf-8')).toBe('beta')
    expect(readFileSync(aPath, 'utf-8')).toBe('alpha')
    expect(readFileSync(bPath, 'utf-8')).toBe('beta')
    expect(readFileSync(keepPath, 'utf-8')).toBe('keep')
    expect(fileExplorerHasUndo()).toBe(true)
    expect(fileExplorerHasRedo()).toBe(false)
  })
})
