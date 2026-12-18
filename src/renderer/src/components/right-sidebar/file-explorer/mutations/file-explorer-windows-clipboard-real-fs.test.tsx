// @vitest-environment happy-dom
import React from 'react'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { group } from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { createFileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import { useFileExplorerClipboardCommands } from './use-file-explorer-clipboard-commands'

const WORKTREE_ID = 'folder:folder-1'
const initialStoreState = useAppStore.getInitialState()
const originalUserAgent = navigator.userAgent
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
const tempRoots: string[] = []

const confirmWrapper = ({ children }: { children: React.ReactNode }): React.ReactElement =>
  React.createElement(ConfirmationDialogContext.Provider, { value: async () => true }, children)

function setUserAgent(value: string): void {
  Object.defineProperty(navigator, 'userAgent', { value, configurable: true })
}

function fileNode(path: string): TreeNode {
  return {
    name: basename(path),
    path,
    relativePath: basename(path),
    isDirectory: false,
    isSymlink: false,
    depth: 1,
    operationOwner: { kind: 'local' }
  }
}

function makeTempRoot(prefix: string): string {
  const root = mkdtempSync(join(resolve(process.env.TMPDIR ?? '.tmp'), prefix))
  tempRoots.push(root)
  return root
}

function seedLocalStore(repoPath: string): void {
  useAppStore.setState(initialStoreState, true)
  useAppStore.setState({
    settings: getDefaultSettings('/fixture-home'),
    folderWorkspaces: [makeFolderWorkspace({ folderPath: repoPath, executionHostId: 'local' })],
    projectGroups: [group('group-1', 'group', { executionHostId: 'local' })],
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: 'local'
  })
}

describe('Windows Explorer clipboard paste on a local folder', () => {
  let repoPath: string
  let sourceDir: string
  let clipboardFiles: string[]
  let clipboardSequence: number
  let refreshDir: ReturnType<typeof vi.fn<(dirPath: string) => Promise<void>>>
  let setSelectedPath: ReturnType<typeof vi.fn<(path: string | null) => void>>

  beforeEach(() => {
    setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    const root = makeTempRoot('win-clipboard-local-')
    repoPath = join(root, 'repo')
    sourceDir = join(root, 'sources')
    mkdirSync(join(repoPath, 'sub'), { recursive: true })
    mkdirSync(join(sourceDir, 'bundle', 'nested'), { recursive: true })
    writeFileSync(join(repoPath, 'sub', 'existing.ts'), 'existing')
    writeFileSync(join(sourceDir, 'one.txt'), 'one')
    writeFileSync(join(sourceDir, 'two.txt'), 'two')
    writeFileSync(join(sourceDir, 'bundle', 'nested', 'leaf.txt'), 'leaf')
    clipboardFiles = [
      join(sourceDir, 'one.txt'),
      join(sourceDir, 'two.txt'),
      join(sourceDir, 'bundle')
    ]
    clipboardSequence = 50
    refreshDir = vi.fn<(dirPath: string) => Promise<void>>(async () => undefined)
    setSelectedPath = vi.fn<(path: string | null) => void>()
    seedLocalStore(repoPath)

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        ui: {
          readWindowsFileExplorerClipboard: async () => ({
            sequenceNumber: clipboardSequence,
            filePaths: [...clipboardFiles],
            hasImage: false
          })
        },
        fs: {
          prepareDroppedPaths: async ({ paths }: { paths: string[] }) => ({
            paths,
            failures: []
          }),
          importExternalPaths: async ({
            sourcePaths,
            destDir
          }: {
            sourcePaths: string[]
            destDir: string
          }) => {
            mkdirSync(destDir, { recursive: true })
            return {
              results: sourcePaths.map((sourcePath) => {
                const isDirectory = statSync(sourcePath).isDirectory()
                const destPath = join(destDir, basename(sourcePath))
                if (isDirectory) {
                  cpSync(sourcePath, destPath, { recursive: true })
                } else {
                  copyFileSync(sourcePath, destPath)
                }
                return {
                  sourcePath,
                  status: 'imported' as const,
                  destPath,
                  kind: isDirectory ? ('directory' as const) : ('file' as const),
                  renamed: false
                }
              })
            }
          }
        }
      }
    })
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
    setUserAgent(originalUserAgent)
    if (originalApiDescriptor) {
      Object.defineProperty(window, 'api', originalApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
    for (const root of tempRoots.splice(0)) {
      rmSync(root, { recursive: true, force: true })
    }
    vi.restoreAllMocks()
  })

  it('writes a Windows file list into a selected file parent and the display root', async () => {
    const selectedFile = fileNode(join(repoPath, 'sub', 'existing.ts'))
    const { result } = renderHook(
      () =>
        useFileExplorerClipboardCommands({
          activeWorktreeId: WORKTREE_ID,
          worktreePath: repoPath,
          displayRootPath: repoPath,
          connectionId: null,
          operationOwner: { kind: 'local' },
          rowProjection: createFileExplorerRowProjection([selectedFile]),
          selectedPaths: new Set(),
          expanded: new Set(),
          refreshDir,
          setSelectedPath,
          moveDrop: vi.fn(async () => true)
        }),
      { wrapper: confirmWrapper }
    )

    act(() => result.current.paste(selectedFile))
    await waitFor(() => {
      expect(readFileSync(join(repoPath, 'sub', 'one.txt'), 'utf-8')).toBe('one')
    })
    expect(readFileSync(join(repoPath, 'sub', 'two.txt'), 'utf-8')).toBe('two')
    expect(readFileSync(join(repoPath, 'sub', 'bundle', 'nested', 'leaf.txt'), 'utf-8')).toBe(
      'leaf'
    )
    expect(existsSync(join(sourceDir, 'one.txt'))).toBe(true)
    expect(readFileSync(join(repoPath, 'sub', 'existing.ts'), 'utf-8')).toBe('existing')
    expect(refreshDir).toHaveBeenCalledWith(join(repoPath, 'sub'))
    expect(setSelectedPath).toHaveBeenCalledWith(join(repoPath, 'sub', 'one.txt'))

    clipboardSequence = 51
    act(() => result.current.paste(null))
    await waitFor(() => {
      expect(readFileSync(join(repoPath, 'one.txt'), 'utf-8')).toBe('one')
    })
    expect(readFileSync(join(repoPath, 'two.txt'), 'utf-8')).toBe('two')
    expect(readFileSync(join(repoPath, 'bundle', 'nested', 'leaf.txt'), 'utf-8')).toBe('leaf')
    expect(existsSync(join(sourceDir, 'one.txt'))).toBe(true)
    expect(refreshDir).toHaveBeenCalledWith(repoPath)
    expect(setSelectedPath).toHaveBeenCalledWith(join(repoPath, 'one.txt'))
  })
})
