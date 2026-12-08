import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import { editorTabFileAccess } from '@/lib/files/access/local-file-access'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import type { FileExplorerOperationOwner, TreeNode } from '../tree/file-explorer-types'
import { compareFileExplorerNodes } from './file-explorer-file-comparison'

const worktreeId = 'folder:folder-1'
const root = '/work/platform'

function file(name: string, operationOwner: FileExplorerOperationOwner): TreeNode {
  return {
    path: `${root}/${name}`,
    name,
    relativePath: name,
    isDirectory: false,
    depth: 0,
    operationOwner
  }
}

afterEach(() => useAppStore.setState(useAppStore.getInitialState(), true))

it('reads the two sides through the owning paired runtime, retaining its nested SSH target', async () => {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/fixture'), activeRuntimeEnvironmentId: 'other-server' },
    activeWorktreeId: worktreeId,
    activeWorkspaceExecutionHostId: 'runtime:owner',
    folderWorkspaces: [
      makeFolderWorkspace({ executionHostId: 'runtime:owner', connectionId: 'nested-ssh' }),
      makeFolderWorkspace({ executionHostId: 'local', folderPath: root })
    ]
  })
  const owner = {
    kind: 'runtime',
    environmentId: 'owner',
    executionHostId: 'ssh:nested-ssh'
  } as const
  await compareFileExplorerNodes({
    files: [file('a.txt', owner), file('b.txt', owner)],
    worktreeId,
    statPath: async () => ({ isDirectory: false }),
    markPathAsDirectory: () => {}
  })
  const state = useAppStore.getState()
  const comparison = state.openFiles[0]?.fileComparison
  expect(comparison).toBeDefined()
  for (const side of [comparison!.left, comparison!.right]) {
    const context = getEditorFileReadContext(state, side, null)
    expect(context).toMatchObject({
      target: { kind: 'environment', environmentId: 'owner' },
      expectedSshTargetId: 'nested-ssh'
    })
    expect(context.connectionId).toBeUndefined()
  }
})

it('does not compare a directory link and retains user-named access for an escaping file link', async () => {
  useAppStore.setState({
    activeWorktreeId: worktreeId,
    activeWorkspaceExecutionHostId: 'local',
    folderWorkspaces: [makeFolderWorkspace({ executionHostId: 'local' })]
  })
  const owner = { kind: 'local' } as const
  const link = { ...file('link', owner), isSymlink: true }
  const peer = file('peer.txt', owner)
  let directoryPath: string | undefined
  const markPathAsDirectory = (path: string): void => {
    directoryPath = path
  }
  await compareFileExplorerNodes({
    files: [link, peer],
    worktreeId,
    statPath: async () => ({ isDirectory: true, escapesWorktree: true }),
    markPathAsDirectory
  })
  expect(directoryPath).toBe(link.path)
  expect(useAppStore.getState().openFiles).toEqual([])

  await compareFileExplorerNodes({
    files: [link, peer],
    worktreeId,
    statPath: async () => ({ isDirectory: false, escapesWorktree: true }),
    markPathAsDirectory
  })
  const state = useAppStore.getState()
  const left = state.openFiles[0]?.fileComparison?.left
  expect(left?.relativePath).toBe(link.path)
  expect(editorTabFileAccess(state, left!)).toEqual({ kind: 'user-file' })
})
