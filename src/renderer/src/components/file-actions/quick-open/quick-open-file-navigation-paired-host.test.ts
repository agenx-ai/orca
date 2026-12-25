// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as FileExplorerOwnerModule from '../../right-sidebar/file-explorer/navigation/file-explorer-operation-owner'
import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'
import type * as RuntimeTerminalArtifactGrantModule from '@/runtime/files/grants/runtime-terminal-artifact-grant'
import type { RuntimeTerminalPathResolution } from '../../../../../shared/terminal/runtime-terminal-file-path'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { openQuickOpenFile } from './quick-open-file-navigation'

const callRuntimeRpcMock = vi.hoisted(() => vi.fn())
const hostSavesGrantedFilesMock = vi.hoisted(() => vi.fn(async (_environmentId: string) => true))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeRpcCallModule>()
  return {
    ...actual,
    callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
  }
})

vi.mock('@/runtime/files/grants/runtime-terminal-artifact-grant', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeTerminalArtifactGrantModule>()
  return {
    ...actual,
    hostSavesGrantedFiles: (environmentId: string) => hostSavesGrantedFilesMock(environmentId)
  }
})

vi.mock(
  '../../right-sidebar/file-explorer/navigation/file-explorer-operation-owner',
  async (importOriginal) => {
    const actual = await importOriginal<typeof FileExplorerOwnerModule>()
    return {
      ...actual,
      getFileExplorerOperationOwner: () => ({
        kind: 'runtime' as const,
        environmentId: 'env-1',
        executionHostId: 'runtime:env-1' as const
      }),
      captureFileExplorerOperationGuard: () => ({
        route: {
          target: { kind: 'environment' as const, environmentId: 'env-1' }
        },
        assertCurrent: () => undefined
      })
    }
  }
)

const WORKTREE_ID = 'folder:folder-1'
const WORKTREE_SELECTOR = 'id:folder:folder-1'
const REMOTE_ROOT = '/remote/repo'
const initialStoreState = useAppStore.getInitialState()
const frames: FrameRequestCallback[] = []

function flushRevealFrames(): void {
  for (let round = 0; round < 2; round++) {
    const pending = frames.splice(0)
    for (const callback of pending) {
      callback(0)
    }
  }
}

function missingResolution(): RuntimeTerminalPathResolution {
  return {
    worktree: WORKTREE_SELECTOR,
    relativePath: null,
    absolutePath: null,
    exists: false,
    isDirectory: false
  }
}

function fileResolution(
  absolutePath: string,
  relativePath: string | null,
  grantId?: string
): RuntimeTerminalPathResolution {
  return {
    worktree: WORKTREE_SELECTOR,
    relativePath,
    absolutePath,
    exists: true,
    isDirectory: false,
    ...(grantId
      ? {
          openTarget: {
            kind: 'absolute-file' as const,
            provider: 'ssh' as const,
            absolutePath,
            grantId
          }
        }
      : {})
  }
}

function requestedPathText(call: unknown[]): string {
  const params = call[2]
  if (!params || typeof params !== 'object' || !('pathText' in params)) {
    throw new Error('Expected files.resolveTerminalPath params with pathText')
  }
  return typeof params.pathText === 'string' ? params.pathText : ''
}

describe('openQuickOpenFile on a paired host', () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({
      folderWorkspaces: [
        makeFolderWorkspace({ folderPath: REMOTE_ROOT, executionHostId: 'runtime:env-1' })
      ],
      activeWorktreeId: WORKTREE_ID,
      activeWorkspaceExecutionHostId: 'runtime:env-1',
      openFiles: [],
      pendingEditorReveal: null
    })
    callRuntimeRpcMock.mockReset()
    hostSavesGrantedFilesMock.mockReset().mockResolvedValue(true)
    frames.length = 0
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useAppStore.setState(initialStoreState, true)
  })

  it('opens a paired-host workspace file through the host stat at its line and column', async () => {
    callRuntimeRpcMock.mockResolvedValue({
      size: 128,
      mtime: 1000,
      isDirectory: false,
      isSymlink: false
    })
    await openQuickOpenFile(
      'src/app.ts',
      WORKTREE_ID,
      REMOTE_ROOT,
      { pathQuery: 'src/app.ts', line: 12, column: 4 },
      'src/app.ts:12:4'
    )

    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(1)
    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: 'env-1' },
      'files.stat',
      { worktree: WORKTREE_SELECTOR, relativePath: 'src/app.ts' },
      { timeoutMs: 15000 }
    )
    const state = useAppStore.getState()
    const opened = state.openFiles.find((file) => file.filePath === `${REMOTE_ROOT}/src/app.ts`)
    expect(opened).toMatchObject({
      relativePath: 'src/app.ts',
      runtimeEnvironmentId: 'env-1',
      language: 'typescript'
    })
    flushRevealFrames()
    expect(useAppStore.getState().pendingEditorReveal).toEqual(
      expect.objectContaining({
        filePath: `${REMOTE_ROOT}/src/app.ts`,
        fileId: opened?.id,
        line: 12,
        column: 4,
        matchLength: 0
      })
    )
  })

  it('opens a paired-host absolute file outside the workspace with its grant and line', async () => {
    callRuntimeRpcMock.mockImplementation(
      async (_target: unknown, _method: string, params: { pathText: string }) => {
        if (params.pathText.endsWith(':5:2')) {
          return missingResolution()
        }
        return fileResolution('/srv/data/notes.txt', null, 'grant-1')
      }
    )
    await openQuickOpenFile(
      '/srv/data/notes.txt',
      WORKTREE_ID,
      REMOTE_ROOT,
      { pathQuery: '/srv/data/notes.txt', line: 5, column: 2 },
      '/srv/data/notes.txt:5:2'
    )

    expect(callRuntimeRpcMock.mock.calls.map(requestedPathText)).toEqual([
      '/srv/data/notes.txt:5:2',
      '/srv/data/notes.txt'
    ])
    expect(hostSavesGrantedFilesMock).toHaveBeenCalledWith('env-1')
    const state = useAppStore.getState()
    const opened = state.openFiles.find((file) => file.filePath === '/srv/data/notes.txt')
    expect(opened).toMatchObject({
      relativePath: '/srv/data/notes.txt',
      runtimeEnvironmentId: 'env-1',
      terminalArtifactGrantId: 'grant-1'
    })
    expect(opened?.readOnly).toBeUndefined()
    flushRevealFrames()
    expect(useAppStore.getState().pendingEditorReveal).toEqual(
      expect.objectContaining({
        filePath: '/srv/data/notes.txt',
        fileId: opened?.id,
        line: 5,
        column: 2,
        matchLength: 0
      })
    )
  })

  it('expands a paired-host home path through resolveTerminalPath and opens it at the position', async () => {
    callRuntimeRpcMock.mockImplementation(
      async (_target: unknown, _method: string, params: { pathText: string }) => {
        if (params.pathText.endsWith(':7:3')) {
          return missingResolution()
        }
        return fileResolution('/home/dev/notes.md', null, 'grant-2')
      }
    )
    await openQuickOpenFile(
      '~/notes.md',
      WORKTREE_ID,
      REMOTE_ROOT,
      { pathQuery: '~/notes.md', line: 7, column: 3 },
      '~/notes.md:7:3'
    )

    expect(callRuntimeRpcMock.mock.calls.map(requestedPathText)).toEqual([
      '~/notes.md:7:3',
      '~/notes.md'
    ])
    const state = useAppStore.getState()
    const opened = state.openFiles.find((file) => file.filePath === '/home/dev/notes.md')
    expect(opened).toMatchObject({
      relativePath: '/home/dev/notes.md',
      runtimeEnvironmentId: 'env-1',
      terminalArtifactGrantId: 'grant-2',
      language: 'markdown'
    })
    flushRevealFrames()
    expect(useAppStore.getState().pendingEditorReveal).toEqual(
      expect.objectContaining({
        filePath: '/home/dev/notes.md',
        fileId: opened?.id,
        line: 7,
        column: 3,
        matchLength: 0
      })
    )
  })
})
