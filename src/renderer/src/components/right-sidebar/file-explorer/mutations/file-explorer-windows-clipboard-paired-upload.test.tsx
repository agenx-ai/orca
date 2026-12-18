// @vitest-environment happy-dom
import React from 'react'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { posix } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { group } from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { createFileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import { getFileExplorerOperationOwner } from '../navigation/file-explorer-operation-owner'
import { useFileExplorerClipboardCommands } from './use-file-explorer-clipboard-commands'

const WORKTREE_ID = 'folder:folder-1'
const REMOTE_REPO = '/home/me/repo'
const initialStoreState = useAppStore.getInitialState()
const originalUserAgent = navigator.userAgent
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
const STAGED_IDENTITY = { byteLength: 4, inode: 11, deviceId: 22, modifiedAtMs: 1234 }

const { calls, rpcMock } = vi.hoisted(() => {
  const calls: { method: string; params: unknown }[] = []
  const rpcMock = vi.fn(
    async (_target: unknown, method: string, params: unknown): Promise<Record<string, unknown>> => {
      calls.push({ method, params })
      if (method === 'status.get') {
        return { runtimeId: 'runtime-1', capabilities: ['files.mutation-ownership.v1'] }
      }
      return {}
    }
  )
  return { calls, rpcMock }
})

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: rpcMock
}))

vi.mock('@/runtime/files/metadata/runtime-file-metadata-client', () => ({
  runtimePathExists: async () => false
}))

const confirmWrapper = ({ children }: { children: React.ReactNode }): React.ReactElement =>
  React.createElement(ConfirmationDialogContext.Provider, { value: async () => true }, children)

function setUserAgent(value: string): void {
  Object.defineProperty(navigator, 'userAgent', { value, configurable: true })
}

function makeNode(path: string, isDirectory: boolean): TreeNode {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return {
    name,
    path,
    relativePath: path.startsWith(`${REMOTE_REPO}/`) ? path.slice(REMOTE_REPO.length + 1) : name,
    isDirectory,
    isSymlink: false,
    depth: path.split('/').length - 3,
    operationOwner: getFileExplorerOperationOwner(WORKTREE_ID)
  }
}

function seedPairedStore(): void {
  useAppStore.setState(initialStoreState, true)
  const hostId = 'runtime:env-1'
  useAppStore.setState({
    settings: getDefaultSettings('/fixture-home'),
    folderWorkspaces: [makeFolderWorkspace({ folderPath: REMOTE_REPO, executionHostId: hostId })],
    projectGroups: [group('group-1', 'group', { executionHostId: hostId })],
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: hostId
  })
}

describe('Windows Explorer clipboard paste to a paired host', () => {
  let clipboardSequence: number
  let stageMock: ReturnType<typeof vi.fn>
  let uploadMock: ReturnType<typeof vi.fn>
  let refreshDir: ReturnType<typeof vi.fn<(dirPath: string) => Promise<void>>>
  let setSelectedPath: ReturnType<typeof vi.fn<(path: string | null) => void>>
  const sourceFile = 'C:\\Users\\a\\one.txt'
  const sourceDir = 'C:\\Users\\a\\docs'

  beforeEach(() => {
    calls.length = 0
    rpcMock.mockClear()
    setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    seedPairedStore()
    clipboardSequence = 70
    refreshDir = vi.fn<(dirPath: string) => Promise<void>>(async () => undefined)
    setSelectedPath = vi.fn<(path: string | null) => void>()
    stageMock = vi.fn(async ({ sourcePaths }: { sourcePaths: string[] }) => ({
      sources: sourcePaths.map((sourcePath) =>
        sourcePath === sourceDir
          ? {
              status: 'staged' as const,
              kind: 'directory' as const,
              name: 'docs',
              sourcePath,
              entries: [
                { kind: 'directory' as const, relativePath: '' },
                {
                  kind: 'file' as const,
                  relativePath: 'readme.txt',
                  ...STAGED_IDENTITY
                }
              ]
            }
          : {
              status: 'staged' as const,
              kind: 'file' as const,
              name: 'one.txt',
              sourcePath,
              entries: [{ kind: 'file' as const, relativePath: '', ...STAGED_IDENTITY }]
            }
      )
    }))
    uploadMock = vi.fn(async () => ({ byteLength: STAGED_IDENTITY.byteLength }))

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        ui: {
          readWindowsFileExplorerClipboard: async () => ({
            sequenceNumber: clipboardSequence,
            filePaths: [sourceFile, sourceDir],
            hasImage: false
          })
        },
        fs: {
          prepareDroppedPaths: async ({ paths }: { paths: string[] }) => ({
            paths,
            failures: []
          }),
          stageExternalPathsForRuntimeUpload: stageMock,
          uploadExternalFileToRuntime: uploadMock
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
    vi.clearAllMocks()
  })

  it('stages and uploads clipboard files and directories into a selected file parent and the display root', async () => {
    const owner = getFileExplorerOperationOwner(WORKTREE_ID)
    expect(owner).toEqual({
      kind: 'runtime',
      environmentId: 'env-1',
      executionHostId: 'runtime:env-1'
    })
    const selectedFile = makeNode(posix.join(REMOTE_REPO, 'sub', 'existing.ts'), false)
    const { result } = renderHook(
      () =>
        useFileExplorerClipboardCommands({
          activeWorktreeId: WORKTREE_ID,
          worktreePath: REMOTE_REPO,
          displayRootPath: REMOTE_REPO,
          connectionId: null,
          operationOwner: owner,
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
      expect(
        calls.filter((call) => call.method === 'files.commitUpload').map((call) => call.params)
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            worktree: `id:${WORKTREE_ID}`,
            finalRelativePath: 'sub/one.txt'
          }),
          expect.objectContaining({
            worktree: `id:${WORKTREE_ID}`,
            finalRelativePath: 'sub/docs/readme.txt'
          })
        ])
      )
    })
    expect(stageMock).toHaveBeenCalledWith(
      expect.objectContaining({ sourcePaths: [sourceFile, sourceDir] })
    )
    expect(uploadMock).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: 'env-1',
        sourceRootPath: sourceFile,
        entryRelativePath: '',
        worktree: `id:${WORKTREE_ID}`
      })
    )
    expect(uploadMock).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: 'env-1',
        sourceRootPath: sourceDir,
        entryRelativePath: 'readme.txt',
        worktree: `id:${WORKTREE_ID}`
      })
    )
    expect(calls.filter((call) => call.method === 'files.createDirNoClobber')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          params: expect.objectContaining({
            worktree: `id:${WORKTREE_ID}`,
            relativePath: 'sub/docs'
          })
        })
      ])
    )
    expect(
      calls.filter((call) => call.method === 'files.delete').map((call) => call.params)
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          worktree: `id:${WORKTREE_ID}`,
          relativePath: expect.stringContaining('.orca-upload-')
        })
      ])
    )
    expect(refreshDir).toHaveBeenCalledWith(posix.join(REMOTE_REPO, 'sub'))
    expect(setSelectedPath).toHaveBeenCalledWith(posix.join(REMOTE_REPO, 'sub', 'one.txt'))

    clipboardSequence = 71
    calls.length = 0
    uploadMock.mockClear()
    act(() => result.current.paste(null))
    await waitFor(() => {
      expect(
        calls.filter((call) => call.method === 'files.commitUpload').map((call) => call.params)
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            worktree: `id:${WORKTREE_ID}`,
            finalRelativePath: 'one.txt'
          }),
          expect.objectContaining({
            worktree: `id:${WORKTREE_ID}`,
            finalRelativePath: 'docs/readme.txt'
          })
        ])
      )
    })
    expect(uploadMock).toHaveBeenCalledTimes(2)
    expect(refreshDir).toHaveBeenCalledWith(REMOTE_REPO)
    expect(setSelectedPath).toHaveBeenCalledWith(posix.join(REMOTE_REPO, 'one.txt'))
  })
})
