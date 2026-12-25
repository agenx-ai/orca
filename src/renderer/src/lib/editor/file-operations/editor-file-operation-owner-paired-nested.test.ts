// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'
import { FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY } from '../../../../../shared/file-access/files-runtime-capabilities'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { useAppStore } from '@/store/index'
import { workingFileOwner } from '@/components/editor/panel/editor-working-file-owner'
import { statRuntimePath } from '@/runtime/files/metadata/runtime-file-metadata-client'
import { renameFileOnDisk } from './rename-file'
import { getEditorFileReadContext } from './editor-file-operation-owner'
import { resolveWorkspaceDirectory } from '../../workspace/paths/workspace-directory'

const callRuntimeRpc = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeRpcCallModule>()),
  callRuntimeRpc
}))

const ENV_A = 'env-folder-a'
const ENV_B = 'env-folder-b'
const HOST_A = toRuntimeExecutionHostId(ENV_A)
const HOST_B = toRuntimeExecutionHostId(ENV_B)
const FOLDER_SELECTOR = 'folder:f1'
const NESTED_RELATIVE = 'libs/core'
const NESTED_WORKTREE = createFolderNestedGitSelector(FOLDER_SELECTOR, NESTED_RELATIVE)
const FOLDER_PATH_A = '/work/host-a/folder'
const FOLDER_PATH_B = '/work/host-b/folder'
const initialAppState = useAppStore.getInitialState()

function seedPairedFolders(): void {
  useAppStore.setState(initialAppState, true)
  useAppStore.setState({
    folderWorkspaces: [
      folder('f1', 'g1', { folderPath: FOLDER_PATH_A, executionHostId: HOST_A }),
      folder('f1', 'g1', { folderPath: FOLDER_PATH_B, executionHostId: HOST_B })
    ],
    projectGroups: [
      group('g1', 'group', { executionHostId: HOST_A }),
      group('g1', 'group', { executionHostId: HOST_B })
    ],
    runtimeEnvironments: [
      publicRuntimeEnvironment({ id: ENV_A, name: 'Host A' }),
      publicRuntimeEnvironment({ id: ENV_B, name: 'Host B' })
    ],
    runtimeEnvironmentCatalogHydrated: true,
    repos: [],
    worktreesByRepo: {},
    activeWorktreeId: FOLDER_SELECTOR,
    activeWorkspaceExecutionHostId: HOST_A,
    openFiles: [],
    activeFileId: null
  })
}

function openNestedEditFile(folderPath: string, envId: string) {
  const owner = workingFileOwner({ worktreeId: NESTED_WORKTREE, relativePath: 'src/a.ts' })
  const filePath = `${folderPath}/${NESTED_RELATIVE}/src/a.ts`
  useAppStore.getState().openFile(
    {
      filePath,
      ...owner,
      runtimeEnvironmentId: envId,
      language: 'typescript',
      mode: 'edit'
    },
    { placementWorkspaceId: FOLDER_SELECTOR, selection: 'none' }
  )
  const file = useAppStore.getState().openFiles.find((open) => open.filePath === filePath)
  if (!file) {
    throw new Error('expected the nested edit file to open')
  }
  return file
}

beforeEach(() => {
  callRuntimeRpc.mockReset()
  callRuntimeRpc.mockImplementation(async (_target: unknown, method: string) => {
    if (method === 'status.get') {
      return {
        runtimeId: 'runtime-paired-folder',
        capabilities: [FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY]
      }
    }
    if (method === 'files.stat') {
      return { size: 12, isDirectory: false, mtime: 123 }
    }
    return undefined
  })
  seedPairedFolders()
})

afterEach(() => {
  vi.clearAllMocks()
  useAppStore.setState(initialAppState, true)
})

describe('paired nested files address stat and rename through the parent folder workspace', () => {
  it('keeps each twin nested file tied to its own host path and folder selector across active-host switches for stat and rename', async () => {
    const stateA = useAppStore.getState()
    expect(resolveWorkspaceDirectory(stateA, NESTED_WORKTREE)).toBeNull()
    expect(resolveWorkspaceDirectory(stateA, NESTED_WORKTREE, HOST_A)).toBe(
      `${FOLDER_PATH_A}/${NESTED_RELATIVE}`
    )
    expect(resolveWorkspaceDirectory(stateA, NESTED_WORKTREE, HOST_B)).toBe(
      `${FOLDER_PATH_B}/${NESTED_RELATIVE}`
    )

    const fileA = openNestedEditFile(FOLDER_PATH_A, ENV_A)
    expect(fileA.operationProvenance?.generation.route).toMatchObject({
      executionHostId: HOST_A,
      runtimeEnvironmentId: ENV_A
    })
    const contextA = getEditorFileReadContext(useAppStore.getState(), fileA, null)
    expect(contextA).toMatchObject({
      target: { kind: 'environment', environmentId: ENV_A },
      worktreeId: FOLDER_SELECTOR,
      worktreePath: FOLDER_PATH_A
    })
    await statRuntimePath(contextA, fileA.filePath)
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: ENV_A },
      'files.stat',
      {
        worktree: `id:${FOLDER_SELECTOR}`,
        relativePath: `${NESTED_RELATIVE}/src/a.ts`
      },
      { timeoutMs: 15_000 }
    )

    useAppStore.setState({ activeWorkspaceExecutionHostId: HOST_B })
    expect(resolveWorkspaceDirectory(useAppStore.getState(), NESTED_WORKTREE)).toBeNull()
    expect(resolveWorkspaceDirectory(useAppStore.getState(), NESTED_WORKTREE, HOST_A)).toBe(
      `${FOLDER_PATH_A}/${NESTED_RELATIVE}`
    )
    expect(resolveWorkspaceDirectory(useAppStore.getState(), NESTED_WORKTREE, HOST_B)).toBe(
      `${FOLDER_PATH_B}/${NESTED_RELATIVE}`
    )
    const contextAAfterSwitch = getEditorFileReadContext(useAppStore.getState(), fileA, null)
    expect(contextAAfterSwitch).toMatchObject({
      target: { kind: 'environment', environmentId: ENV_A },
      worktreePath: FOLDER_PATH_A
    })
    await statRuntimePath(contextAAfterSwitch, fileA.filePath)
    expect(callRuntimeRpc).toHaveBeenLastCalledWith(
      { kind: 'environment', environmentId: ENV_A },
      'files.stat',
      {
        worktree: `id:${FOLDER_SELECTOR}`,
        relativePath: `${NESTED_RELATIVE}/src/a.ts`
      },
      { timeoutMs: 15_000 }
    )

    const fileB = openNestedEditFile(FOLDER_PATH_B, ENV_B)
    const contextB = getEditorFileReadContext(useAppStore.getState(), fileB, null)
    expect(contextB).toMatchObject({
      target: { kind: 'environment', environmentId: ENV_B },
      worktreeId: FOLDER_SELECTOR,
      worktreePath: FOLDER_PATH_B
    })
    await statRuntimePath(contextB, fileB.filePath)
    expect(callRuntimeRpc).toHaveBeenLastCalledWith(
      { kind: 'environment', environmentId: ENV_B },
      'files.stat',
      {
        worktree: `id:${FOLDER_SELECTOR}`,
        relativePath: `${NESTED_RELATIVE}/src/a.ts`
      },
      { timeoutMs: 15_000 }
    )

    useAppStore.setState({ activeWorkspaceExecutionHostId: HOST_A }, false)
    useAppStore.setState({ openFiles: [], activeFileId: null })
    callRuntimeRpc.mockClear()
    await renameFileOnDisk({
      oldPath: `${FOLDER_PATH_A}/${NESTED_RELATIVE}/src/a.ts`,
      newName: 'b.ts',
      worktreeId: FOLDER_SELECTOR,
      worktreePath: FOLDER_PATH_A
    })
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: ENV_A },
      'status.get',
      undefined,
      expect.objectContaining({ timeoutMs: 15_000 })
    )
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: ENV_A },
      'files.rename',
      expect.objectContaining({
        worktree: `id:${FOLDER_SELECTOR}`,
        oldRelativePath: `${NESTED_RELATIVE}/src/a.ts`,
        newRelativePath: `${NESTED_RELATIVE}/src/b.ts`
      }),
      expect.objectContaining({ timeoutMs: 15_000 })
    )

    callRuntimeRpc.mockClear()
    useAppStore.setState({ activeWorkspaceExecutionHostId: HOST_B }, false)
    await renameFileOnDisk({
      oldPath: `${FOLDER_PATH_B}/${NESTED_RELATIVE}/src/a.ts`,
      newName: 'b.ts',
      worktreeId: FOLDER_SELECTOR,
      worktreePath: FOLDER_PATH_B
    })
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: ENV_B },
      'files.rename',
      expect.objectContaining({
        worktree: `id:${FOLDER_SELECTOR}`,
        oldRelativePath: `${NESTED_RELATIVE}/src/a.ts`,
        newRelativePath: `${NESTED_RELATIVE}/src/b.ts`
      }),
      expect.objectContaining({ timeoutMs: 15_000 })
    )
  })
})
