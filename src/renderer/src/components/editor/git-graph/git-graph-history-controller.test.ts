import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { useAppStore } from '@/store/index'
import { gitGraphTabId } from '@/lib/source-control/graph/git-graph-tab'
import { GitGraphHistoryController } from './git-graph-history-controller'
import { local, repo } from './git-graph-workspace.test-fixtures'

const hostCapabilities = vi.hoisted((): { current: string[] } => ({ current: [] }))
const getRuntimeGitHistory = vi.hoisted(() => vi.fn())

vi.mock('@/runtime/rpc/compatibility/runtime-compatibility-cache', () => ({
  readCachedRuntimeEnvironmentCapability: (_environmentId: string, capability: string) =>
    hostCapabilities.current.includes(capability)
}))
vi.mock('@/runtime/rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentSupportsCapabilities: async (_environmentId: string, capabilities: string[]) =>
    capabilities.map((capability) => hostCapabilities.current.includes(capability))
}))
vi.mock('@/runtime/source-control/git/runtime-git-status-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRuntimeGitHistory
}))

describe('GitGraphHistoryController load errors', () => {
  it.each([
    [
      "Error invoking remote method 'git:history': Error: Command failed: git log --format=%H HEAD\nfatal: your current branch 'main' does not have any commits yet",
      "fatal: your current branch 'main' does not have any commits yet"
    ],
    [
      "Error invoking remote method 'git:history': WslDistroStoppedError: WSL distro 'Ubuntu' is not running.",
      "WSL distro 'Ubuntu' is not running."
    ],
    [
      "Error invoking remote method 'git:history': Error: Command failed: git log --format=%H HEAD\nwarning: ignoring bad config\nhint: retry after fixing it\nfatal: bad revision 'missing'",
      "fatal: bad revision 'missing'"
    ],
    [
      "Error invoking remote method 'git:history': Error: Command failed: git log --format=%H HEAD\nwarning: noisy stderr line\nerror: could not read log file",
      'error: could not read log file'
    ]
  ])('shows the reason without the IPC wrapper: %s', async (message, reason) => {
    useAppStore.setState({
      repos: [repo],
      worktreesByRepo: { [repo.id]: [local] },
      activeWorktreeId: local.id,
      activeWorkspaceExecutionHostId: 'local'
    })
    getRuntimeGitHistory.mockReset().mockRejectedValueOnce(new Error(message))
    const controller = new GitGraphHistoryController(local.id, gitGraphTabId(local.id, 'local'))
    await controller.refresh()
    expect(controller.view.getState().error).toBe(reason)
  })

  it('falls back to the generic error when the failure has no detail', async () => {
    useAppStore.setState({
      repos: [repo],
      worktreesByRepo: { [repo.id]: [local] },
      activeWorktreeId: local.id,
      activeWorkspaceExecutionHostId: 'local'
    })
    getRuntimeGitHistory.mockReset().mockRejectedValueOnce(new Error('   '))
    const controller = new GitGraphHistoryController(local.id, gitGraphTabId(local.id, 'local'))
    await controller.refresh()
    expect(controller.view.getState().error).toBe('Failed to load Git history')
  })
})

describe('a restored paired Git Graph tab', () => {
  const LEGACY_ID = `${local.id}::git-graph`
  const REMOTE_HOST = 'runtime:env-1' as const

  function seedPairedHosts(): void {
    const localRepo = { ...repo, executionHostId: 'local' as const }
    const remoteRepo = { ...repo, executionHostId: REMOTE_HOST }
    const remoteWorktree = { ...local, hostId: REMOTE_HOST }
    useAppStore.setState({
      repos: [localRepo, remoteRepo],
      worktreesByRepo: { [repo.id]: [local, remoteWorktree] },
      activeWorktreeId: local.id,
      activeWorkspaceExecutionHostId: 'local',
      openFiles: [
        makeOpenFile({
          id: LEGACY_ID,
          worktreeId: local.id,
          filePath: LEGACY_ID,
          relativePath: 'Git Graph',
          mode: 'git-graph',
          operationProvenance: {
            generation: {
              route: { executionHostId: REMOTE_HOST, runtimeEnvironmentId: 'env-1' },
              runtimeConnectionGeneration: null,
              runtimePairingRevision: undefined,
              runtimeSshGeneration: null,
              nestedSshGeneration: null,
              directSshGeneration: null
            },
            ownershipProjection: 'explicit' as const
          }
        })
      ]
    })
  }

  beforeEach(() => {
    getRuntimeGitHistory.mockReset()
    hostCapabilities.current = []
    seedPairedHosts()
  })

  it('reads from the saved paired host even when another host is active', async () => {
    hostCapabilities.current = ['layout.git-graph-tab.v1']
    getRuntimeGitHistory.mockResolvedValue({
      items: [],
      hasMore: false,
      hasIncomingChanges: false,
      hasOutgoingChanges: false,
      limit: 50
    })
    const controller = new GitGraphHistoryController(local.id, LEGACY_ID)

    await controller.refresh()

    expect(controller.executionHostId).toBe(REMOTE_HOST)
    expect(getRuntimeGitHistory).toHaveBeenCalledTimes(1)
    expect(getRuntimeGitHistory).toHaveBeenCalledWith(
      {
        target: { kind: 'environment', environmentId: 'env-1' },
        worktreeId: local.id,
        worktreePath: '/repo',
        connectionId: undefined
      },
      expect.objectContaining({ limit: 50 })
    )
  })

  it('asks to update the saved paired host instead of reading when that host lacks Git Graph', async () => {
    hostCapabilities.current = ['layout.git-graph-tab.v1']
    getRuntimeGitHistory.mockResolvedValueOnce({
      items: [],
      hasMore: false,
      hasIncomingChanges: false,
      hasOutgoingChanges: false,
      limit: 50
    })
    const localController = new GitGraphHistoryController(
      local.id,
      gitGraphTabId(local.id, 'local')
    )
    await localController.refresh()
    expect(getRuntimeGitHistory).toHaveBeenCalledTimes(1)
    expect(localController.view.getState().error).toBeUndefined()
    getRuntimeGitHistory.mockClear()

    hostCapabilities.current = []
    const restored = new GitGraphHistoryController(local.id, LEGACY_ID)
    await restored.refresh()

    expect(restored.executionHostId).toBe(REMOTE_HOST)
    expect(getRuntimeGitHistory).not.toHaveBeenCalled()
    expect(restored.view.getState().error).toBe(
      'Update Orca on runtime:env-1 to open the Git Graph'
    )
  })
})

const FOLDER_ID = 'folder-repo::/root/work'
const NESTED = createFolderNestedGitSelector(FOLDER_ID, 'services/api')

describe('a restored Git Graph tab whose host is unknown', () => {
  it('reads nothing when its worktree id is listed on two hosts', async () => {
    getRuntimeGitHistory.mockReset()
    const legacyId = `${local.id}::git-graph`
    useAppStore.setState({
      repos: [repo, { ...repo, executionHostId: 'ssh:box' }],
      worktreesByRepo: { [repo.id]: [local, { ...local, hostId: 'ssh:box' }] },
      activeWorktreeId: local.id,
      activeWorkspaceExecutionHostId: 'local',
      unifiedTabsByWorktree: {},
      openFiles: [
        makeOpenFile({
          id: legacyId,
          worktreeId: local.id,
          filePath: legacyId,
          relativePath: 'Git Graph',
          mode: 'git-graph'
        })
      ]
    })
    const controller = new GitGraphHistoryController(local.id, legacyId)

    await controller.refresh()

    expect(controller.executionHostId).toBeUndefined()
    expect(controller.actionScope).toBeNull()
    expect(getRuntimeGitHistory).not.toHaveBeenCalled()
  })
})

describe('a restored Git Graph tab on an old host', () => {
  beforeEach(() => {
    getRuntimeGitHistory.mockReset()
    useAppStore.setState({
      repos: [
        {
          ...repo,
          id: 'folder-repo',
          path: '/root/work',
          kind: 'folder',
          executionHostId: 'runtime:env-1'
        }
      ],
      worktreesByRepo: {
        'folder-repo': [
          {
            ...local,
            id: FOLDER_ID,
            repoId: 'folder-repo',
            path: '/root/work',
            hostId: 'runtime:env-1'
          }
        ]
      },
      activeWorktreeId: FOLDER_ID,
      activeWorkspaceExecutionHostId: 'runtime:env-1'
    })
  })

  it('asks to update the host instead of reading history it cannot resolve', async () => {
    hostCapabilities.current = ['layout.git-graph-tab.v1']
    const controller = new GitGraphHistoryController(NESTED, gitGraphTabId(NESTED, 'runtime:env-1'))

    await controller.refresh()

    expect(getRuntimeGitHistory).not.toHaveBeenCalled()
    expect(controller.view.getState().error).toBe(
      'Update Orca on runtime:env-1 to open the Git Graph'
    )

    hostCapabilities.current = ['layout.git-graph-tab.v1', 'files.nestedSelector.v1']
    getRuntimeGitHistory.mockResolvedValue({
      items: [],
      hasMore: false,
      hasIncomingChanges: false,
      hasOutgoingChanges: false,
      limit: 50
    })
    await controller.refresh()

    expect(getRuntimeGitHistory).toHaveBeenCalledTimes(1)
    expect(controller.view.getState().error).toBeUndefined()
  })
})
