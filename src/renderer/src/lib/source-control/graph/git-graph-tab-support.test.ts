import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { useAppStore } from '@/store/index'
import { gitGraphSupport, probeGitGraphSupport } from './git-graph-tab'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'

const hostCapabilities = vi.hoisted((): { current: string[] } => ({ current: [] }))

vi.mock('@/runtime/rpc/compatibility/runtime-compatibility-cache', () => ({
  readCachedRuntimeEnvironmentCapability: (_environmentId: string, capability: string) =>
    hostCapabilities.current.includes(capability)
}))
vi.mock('@/runtime/rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentSupportsCapabilities: async (_environmentId: string, capabilities: string[]) =>
    capabilities.map((capability) => hostCapabilities.current.includes(capability))
}))

const FOLDER_ID = 'folder-repo::/root/work'
const NESTED = createFolderNestedGitSelector(FOLDER_ID, 'services/api')

describe('Git Graph support for repos nested in an "Open as Folder" project', () => {
  beforeEach(() => {
    useAppStore.setState({
      repos: [
        {
          id: 'folder-repo',
          path: '/root/work',
          displayName: 'Folder',
          badgeColor: '',
          addedAt: 0,
          kind: 'folder',
          executionHostId: 'runtime:env-1'
        }
      ],
      worktreesByRepo: {
        'folder-repo': [
          makeWorktree({
            id: FOLDER_ID,
            repoId: 'folder-repo',
            path: '/root/work',
            hostId: 'runtime:env-1'
          })
        ]
      },
      activeWorktreeId: FOLDER_ID,
      activeWorkspaceExecutionHostId: 'runtime:env-1'
    })
  })

  it('blocks the root selector unless the host supports folder root repositories', async () => {
    const root = createFolderNestedGitSelector(FOLDER_ID, '.')
    hostCapabilities.current = ['layout.git-graph-tab.v1', 'files.nestedSelector.v1']
    expect(gitGraphSupport(root)).toBe(false)
    expect(await probeGitGraphSupport(root)).toBe(false)

    hostCapabilities.current.push('folder.repos.root.v1')
    expect(gitGraphSupport(root)).toBe(true)
    expect(await probeGitGraphSupport(root)).toBe(true)
  })

  it('blocks a host that declares the graph tab but predates nested selectors on project roots', async () => {
    hostCapabilities.current = ['layout.git-graph-tab.v1']

    expect(gitGraphSupport(NESTED)).toBe(false)
    expect(await probeGitGraphSupport(NESTED)).toBe(false)

    hostCapabilities.current = ['layout.git-graph-tab.v1', 'files.nestedSelector.v1']
    expect(gitGraphSupport(NESTED)).toBe(true)
    expect(await probeGitGraphSupport(NESTED)).toBe(true)
  })
})
