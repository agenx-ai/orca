// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import { createFolderNestedGitSelector } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { editorOpenOwner } from './editor-open-owner'
import {
  makeFolderWorkspace,
  makeProjectGroup
} from '../../../../../../shared/folder-workspaces/folder-workspace-host-routing.test-fixture'
import { local, repo } from '@/components/editor/git-graph/git-graph-workspace.test-fixtures'

vi.mock('../../../../../../shared/workspace-layout/layout-owner-switch', () => ({
  ORCA_LAYOUT_OWNER_IS_MAIN: true
}))

const NESTED = createFolderNestedGitSelector('folder:f1', 'aaa')
const WORKTREE = 'r1::/work'

function setFolder(executionHostId: ExecutionHostId, connectionId: string | null = null) {
  useAppStore.setState({
    folderWorkspaces: [
      makeFolderWorkspace({
        id: 'f1',
        projectGroupId: 'g1',
        folderPath: '/work',
        executionHostId,
        connectionId
      })
    ],
    projectGroups: [makeProjectGroup({ id: 'g1', executionHostId, connectionId })]
  })
}

const PROXIED = { executionHostId: 'ssh:box', runtimeEnvironmentId: 'env-1' } as const
const COMMIT = { commitOid: 'c1', parentOid: 'p1', compareRef: 'c1', baseRef: 'p1' }

/** An SSH worktree a paired server dials for this client. */
function setProxiedWorktree() {
  useAppStore.setState({
    repos: [{ ...repo, id: 'r1', path: '/work', executionHostId: 'ssh:box', connectionId: 'box' }],
    worktreesByRepo: {
      r1: [
        {
          ...local,
          id: WORKTREE,
          repoId: 'r1',
          path: '/work',
          hostId: 'ssh:box',
          runtimeOwnerEnvironmentId: 'env-1'
        }
      ]
    }
  })
}

/** Open a diff the way Source Control and the Git graph do, then resolve the read its tab issues. */
function openDiffAndRead(
  worktreeId: string,
  options: { executionHostId?: ExecutionHostId; runtimeEnvironmentId?: string | null }
) {
  const state = useAppStore.getState()
  const owner = editorOpenOwner(state, worktreeId, options)
  const read = getEditorFileReadContext(
    state,
    { worktreeId, filePath: '/work/aaa/a.txt', ...owner },
    '/work/aaa'
  )
  return { owner, read }
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    repos: [],
    worktreesByRepo: {},
    detectedWorktreesByRepo: {},
    folderWorkspaces: [],
    projectGroups: [],
    activeWorktreeId: null,
    activeWorkspaceExecutionHostId: null,
    sshConnectionStates: new Map([
      [
        'box',
        {
          targetId: 'box',
          status: 'connected',
          error: null,
          reconnectAttempt: 0,
          connectionGeneration: 1
        }
      ]
    ]),
    sshStateByEnvironment: new Map(),
    runtimeEnvironments: [],
    runtimeEnvironmentCatalogHydrated: true,
    removedRuntimeEnvironmentIds: new Set()
  })
})

describe('diff tabs of a nested folder repo', () => {
  it('keep the SSH place of a server folder that lives on an SSH target', () => {
    setFolder('runtime:env-1', 'box')

    const { owner, read } = openDiffAndRead(NESTED, {
      executionHostId: 'runtime:env-1',
      runtimeEnvironmentId: 'env-1'
    })

    expect(owner.operationProvenance?.generation.authority?.at).toBe('ssh:box')
    expect(owner.externalSshTargetId).toBeUndefined()
    expect(read).toMatchObject({
      target: { kind: 'environment', environmentId: 'env-1' },
      worktreeId: NESTED,
      expectedExecutionHostId: 'ssh:box'
    })
    expect(read.connectionId).toBeUndefined()
  })

  it('resolve through the parent folder when no host is named', () => {
    setFolder('runtime:env-1')

    const { read } = openDiffAndRead(NESTED, { runtimeEnvironmentId: 'env-1' })

    expect(read).toMatchObject({
      target: { kind: 'environment', environmentId: 'env-1' },
      worktreeId: NESTED
    })
  })
})

describe('diff tabs of a repo worktree', () => {
  it('route an SSH worktree proxied by a paired server through that server', () => {
    setProxiedWorktree()

    const { owner, read } = openDiffAndRead(WORKTREE, PROXIED)

    expect(owner.externalSshTargetId).toBeUndefined()
    expect(read).toMatchObject({ target: { kind: 'environment', environmentId: 'env-1' } })
    expect(read.connectionId).toBeUndefined()
  })

  it('clear a stale SSH marker when a proxied SSH diff tab is reopened', () => {
    setProxiedWorktree()
    const open = () =>
      useAppStore
        .getState()
        .openCommitDiff(
          WORKTREE,
          '/work',
          { path: 'a.txt', status: 'modified' },
          COMMIT,
          'plaintext',
          PROXIED
        )
    open()
    const [opened] = useAppStore.getState().openFiles
    // A tab opened before the fix carried the proxied target as if it were dialed directly.
    useAppStore.setState({ openFiles: [{ ...opened!, externalSshTargetId: 'box' }] })

    open()

    const [reopened] = useAppStore.getState().openFiles
    expect(reopened!.externalSshTargetId).toBeUndefined()
    expect(getEditorFileReadContext(useAppStore.getState(), reopened!, '/work').target).toEqual({
      kind: 'environment',
      environmentId: 'env-1'
    })
  })

  it('refresh the owner of a reopened Conflict Review', () => {
    setProxiedWorktree()
    const open = () =>
      useAppStore.getState().openConflictReview(WORKTREE, '/work', [], 'live-summary', PROXIED)
    open()
    const [opened] = useAppStore.getState().openFiles
    useAppStore.setState({ openFiles: [{ ...opened!, externalSshTargetId: 'box' }] })

    open()

    expect(useAppStore.getState().openFiles[0]!.externalSshTargetId).toBeUndefined()
  })
})
