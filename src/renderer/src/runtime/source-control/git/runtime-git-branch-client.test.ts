import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { REPO_SEARCH_REFS_WORKTREE_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '../../rpc/calls/runtime-rpc-result'
import { runtimeEnvironmentSupportsCapability } from '../../rpc/compatibility/runtime-capability-proof'
import {
  branchSwitchExistingBranch,
  listRuntimeGitBranches,
  searchRuntimeRemoteBranches,
  searchRuntimeWorktreeRemoteBranches,
  switchRuntimeGitBranch
} from './runtime-git-branch-client'

vi.mock('../../rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: vi.fn() }))
vi.mock('../../rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentSupportsCapability: vi.fn()
}))

const NESTED_WORKTREE_ID = createFolderNestedGitSelector('folder-1::/srv/workspace', 'services/api')

const remoteNestedContext = {
  target: { kind: 'environment' as const, environmentId: 'env-remote' },
  worktreeId: NESTED_WORKTREE_ID,
  worktreePath: '/srv/workspace/services/api'
}

const localNestedContext = {
  target: { kind: 'local' as const },
  worktreeId: NESTED_WORKTREE_ID,
  worktreePath: '/workspace/services/api'
}

const remoteRegisteredContext = {
  target: { kind: 'environment' as const, environmentId: 'env-remote' },
  worktreeId: 'repo-1::/srv/project',
  worktreePath: '/srv/project'
}

beforeEach(() => {
  vi.mocked(callRuntimeRpc).mockReset()
  vi.mocked(runtimeEnvironmentSupportsCapability).mockReset()
})

describe('runtime-git-branch-client', () => {
  it('returns null without issuing repo.searchRefs for a nested repo on an older host while still listing local branches', async () => {
    vi.mocked(runtimeEnvironmentSupportsCapability).mockResolvedValue(false)
    const localBranches = {
      current: 'main',
      branches: [
        { name: 'main', current: true },
        { name: 'feat/local', current: false }
      ]
    }
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce(localBranches)

    await expect(listRuntimeGitBranches(remoteNestedContext, true)).resolves.toEqual(localBranches)
    await expect(
      searchRuntimeWorktreeRemoteBranches(remoteNestedContext, 'feat')
    ).resolves.toBeNull()

    expect(runtimeEnvironmentSupportsCapability).toHaveBeenCalledTimes(1)
    expect(runtimeEnvironmentSupportsCapability).toHaveBeenCalledWith(
      'env-remote',
      REPO_SEARCH_REFS_WORKTREE_RUNTIME_CAPABILITY
    )
    expect(callRuntimeRpc).toHaveBeenCalledTimes(1)
    expect(callRuntimeRpc).toHaveBeenCalledWith(remoteNestedContext.target, 'git.localBranches', {
      worktree: `id:${NESTED_WORKTREE_ID}`,
      wakeWslDistro: true
    })
  })

  it('issues worktree-scoped repo.searchRefs for a nested repo when the paired host advertises the capability', async () => {
    vi.mocked(runtimeEnvironmentSupportsCapability).mockResolvedValue(true)
    const remotePage = {
      namespace: 'remote' as const,
      refs: ['origin/nested-only/beta'],
      truncated: false
    }
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce(remotePage)

    await expect(
      searchRuntimeWorktreeRemoteBranches(remoteNestedContext, 'nested-only')
    ).resolves.toEqual(remotePage)

    expect(runtimeEnvironmentSupportsCapability).toHaveBeenCalledWith(
      'env-remote',
      REPO_SEARCH_REFS_WORKTREE_RUNTIME_CAPABILITY
    )
    expect(callRuntimeRpc).toHaveBeenCalledWith(remoteNestedContext.target, 'repo.searchRefs', {
      repo: NESTED_WORKTREE_ID,
      worktree: `id:${NESTED_WORKTREE_ID}`,
      query: 'nested-only',
      limit: 50,
      namespace: 'remote'
    })
  })

  it('issues worktree-scoped repo.searchRefs directly on the local runtime without probing environment capabilities', async () => {
    const remotePage = {
      namespace: 'remote' as const,
      refs: ['origin/local-nested'],
      truncated: false
    }
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce(remotePage)

    await expect(searchRuntimeWorktreeRemoteBranches(localNestedContext, 'local')).resolves.toEqual(
      remotePage
    )

    expect(runtimeEnvironmentSupportsCapability).not.toHaveBeenCalled()
    expect(callRuntimeRpc).toHaveBeenCalledWith(localNestedContext.target, 'repo.searchRefs', {
      repo: NESTED_WORKTREE_ID,
      worktree: `id:${NESTED_WORKTREE_ID}`,
      query: 'local',
      limit: 50,
      namespace: 'remote'
    })
  })

  it('issues project-level repo.searchRefs without a worktree selector for registered repositories', async () => {
    const remotePage = {
      namespace: 'remote' as const,
      refs: ['origin/project-only/alpha'],
      truncated: false
    }
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce(remotePage)

    await expect(
      searchRuntimeRemoteBranches(remoteRegisteredContext, 'repo-1', 'alpha')
    ).resolves.toEqual(remotePage)

    expect(callRuntimeRpc).toHaveBeenCalledWith(remoteRegisteredContext.target, 'repo.searchRefs', {
      repo: 'repo-1',
      query: 'alpha',
      limit: 50,
      namespace: 'remote'
    })
  })

  it('translates method_not_found on branch switch into an update-host error and extracts existingBranch metadata', async () => {
    vi.mocked(callRuntimeRpc).mockRejectedValueOnce(
      new RuntimeRpcCallError(
        {
          id: 'switch-1',
          ok: false,
          error: { code: 'method_not_found', message: 'Unknown method: git.switchBranch' },
          _meta: { runtimeId: 'rt-old' }
        },
        remoteRegisteredContext.target
      )
    )

    await expect(
      switchRuntimeGitBranch(remoteRegisteredContext, { kind: 'local', name: 'main' }, 'PVE Host')
    ).rejects.toThrow('Update Orca on PVE Host to switch branches from here.')

    const existsError = new RuntimeRpcCallError(
      {
        id: 'switch-2',
        ok: false,
        error: {
          code: 'branch_exists',
          message: 'Branch already exists',
          data: { existingBranch: 'feat/already' }
        },
        _meta: { runtimeId: 'rt-new' }
      },
      remoteRegisteredContext.target
    )
    expect(branchSwitchExistingBranch(existsError)).toBe('feat/already')
    expect(branchSwitchExistingBranch(new Error('other'))).toBeNull()
  })
})
