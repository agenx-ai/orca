import { beforeEach, describe, expect, it, vi } from 'vitest'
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
})

const FOLDER_ID = 'folder-repo::/root/work'
const NESTED = createFolderNestedGitSelector(FOLDER_ID, 'services/api')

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
