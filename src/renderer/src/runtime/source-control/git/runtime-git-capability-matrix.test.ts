import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY,
  GIT_BRANCH_FAST_FORWARD_RUNTIME_CAPABILITY,
  GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_COMMIT_AMEND_UPDATE_REQUIRED_MESSAGE,
  GIT_CONTRIBUTORS_RUNTIME_CAPABILITY,
  GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY,
  GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY,
  GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY,
  GIT_PUSH_TO_COMMIT_RUNTIME_CAPABILITY,
  GIT_REF_ACTIONS_RUNTIME_CAPABILITY,
  GIT_REF_ACTIONS_UPDATE_REQUIRED_MESSAGE,
  GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY,
  GIT_REF_WORKING_TREE_COMPARE_RUNTIME_CAPABILITY,
  GIT_STAGE_CONTENT_RUNTIME_CAPABILITY,
  GIT_TASK_FOLDER_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_VIEW_UPDATE_REQUIRED_MESSAGE,
  GIT_WORKTREE_LIST_RUNTIME_CAPABILITY
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { GIT_WRITE_RPC_RESPONSE_TIMEOUT_MS } from '../../../../../shared/git/commands/git-write-rpc-timeout'
import type { GitHistoryResult } from '../../../../../shared/git/history/git-history-types'

const callRuntimeRpc = vi.hoisted(() => vi.fn())

vi.mock('../../rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc
}))

vi.mock('../../rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentCapabilityProof: vi.fn(),
  runtimeEnvironmentSupportsCapability: vi.fn()
}))

vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: vi.fn()
}))

import {
  runtimeEnvironmentCapabilityProof,
  runtimeEnvironmentSupportsCapability
} from '../../rpc/compatibility/runtime-capability-proof'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { getRuntimeGitHistory } from './runtime-git-status-client'
import {
  listRuntimeGitContributors,
  listRuntimeGitWorktrees
} from './runtime-git-repository-view-client'
import {
  runtimeGitTargetCanStageContent,
  stageRuntimeGitContent
} from './runtime-git-working-tree-client'
import { commitRuntimeGit } from './runtime-git-sync-client'
import {
  deleteRuntimeGitRemoteRef,
  fastForwardRuntimeGitBranch,
  pushRuntimeGitCommit
} from './runtime-git-remote-client'
import { dropRuntimeGitStashes, createRuntimeGitStash } from './runtime-git-stash-client'
import {
  getRuntimeGitBranchCompare,
  getRuntimeGitRefWorkingTreeChanges
} from './runtime-git-diff-client'
import { createRuntimeGitTag } from './runtime-git-tag-client'
import { undoRuntimeGitCommit } from './runtime-git-ref-actions-client'
import { commitTaskFolderMember } from './runtime-task-folder-client'

const context = {
  target: { kind: 'environment' as const, environmentId: 'server-old' },
  worktreeId: 'wt-1',
  worktreePath: '/work/wt'
}

const memberRoute = { target: context.target, worktreeId: 'wt-1', hostId: null }

const OID = '34dc2d12519b4440cb6ecf27096b0a97d64ebb56'
const HISTORY: GitHistoryResult = {
  items: [],
  hasIncomingChanges: false,
  hasOutgoingChanges: false,
  hasMore: false,
  limit: 50
}

beforeEach(() => {
  callRuntimeRpc.mockReset()
  vi.mocked(runtimeEnvironmentCapabilityProof).mockReset()
  vi.mocked(runtimeEnvironmentSupportsCapability).mockReset()
  vi.mocked(runtimeEnvironmentSupportsCapability).mockResolvedValue(true)
  vi.mocked(isWebClientLocation).mockReturnValue(false)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Git client capability gates refuse incompatible hosts before sending', () => {
  it.each([
    {
      name: 'filtered history',
      capability: GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY,
      message: GIT_VIEW_UPDATE_REQUIRED_MESSAGE,
      run: () => getRuntimeGitHistory(context, { path: 'src/app.ts' })
    },
    {
      name: 'ancestry-path history',
      capability: GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY,
      message: GIT_VIEW_UPDATE_REQUIRED_MESSAGE,
      run: () => getRuntimeGitHistory(context, { ancestryPath: true })
    },
    {
      name: 'fixed-range history',
      capability: GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY,
      message: GIT_VIEW_UPDATE_REQUIRED_MESSAGE,
      run: () =>
        getRuntimeGitHistory(context, {
          branchOnly: true,
          refs: [OID],
          baseRef: OID
        })
    },
    {
      name: 'amend commit',
      capability: GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
      message: GIT_COMMIT_AMEND_UPDATE_REQUIRED_MESSAGE,
      run: () => commitRuntimeGit(context, 'message', { amend: true })
    },
    {
      name: 'member amend commit',
      capability: GIT_TASK_FOLDER_COMMIT_AMEND_RUNTIME_CAPABILITY,
      message: GIT_COMMIT_AMEND_UPDATE_REQUIRED_MESSAGE,
      run: () =>
        commitTaskFolderMember(memberRoute, {
          memberRootPath: '/work/api',
          message: 'message',
          expectedStatus: 'token',
          amend: true
        })
    },
    {
      name: 'ref action',
      capability: GIT_REF_ACTIONS_RUNTIME_CAPABILITY,
      message: GIT_REF_ACTIONS_UPDATE_REQUIRED_MESSAGE,
      run: () => undoRuntimeGitCommit(context, OID)
    },
    {
      name: 'ref action v2',
      capability: GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY,
      message: GIT_REF_ACTIONS_UPDATE_REQUIRED_MESSAGE,
      run: () => dropRuntimeGitStashes(context, [OID])
    },
    {
      name: 'staged stash create',
      capability: GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY,
      message: GIT_REF_ACTIONS_UPDATE_REQUIRED_MESSAGE,
      run: () => createRuntimeGitStash(context, { staged: true })
    },
    {
      name: 'tag at a target',
      capability: GIT_REF_ACTIONS_RUNTIME_CAPABILITY,
      message: GIT_REF_ACTIONS_UPDATE_REQUIRED_MESSAGE,
      run: () => createRuntimeGitTag(context, 'v1', undefined, OID)
    },
    {
      name: 'remote ref delete',
      capability: GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY,
      message: GIT_REF_ACTIONS_UPDATE_REQUIRED_MESSAGE,
      run: () => deleteRuntimeGitRemoteRef(context, 'origin', { kind: 'branch', name: 'feature' })
    },
    {
      name: 'branch fast-forward',
      capability: GIT_BRANCH_FAST_FORWARD_RUNTIME_CAPABILITY,
      message: GIT_REF_ACTIONS_UPDATE_REQUIRED_MESSAGE,
      run: () =>
        fastForwardRuntimeGitBranch(context, {
          remote: 'origin',
          remoteBranch: 'main',
          branch: 'main'
        })
    },
    {
      name: 'push to commit',
      capability: GIT_PUSH_TO_COMMIT_RUNTIME_CAPABILITY,
      message: GIT_REF_ACTIONS_UPDATE_REQUIRED_MESSAGE,
      run: () =>
        pushRuntimeGitCommit(context, {
          remote: 'origin',
          commitId: OID,
          remoteBranch: 'main'
        })
    },
    {
      name: 'branch compare with head',
      capability: FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY,
      message: GIT_VIEW_UPDATE_REQUIRED_MESSAGE,
      run: () => getRuntimeGitBranchCompare(context, 'main', 'interactive', OID)
    },
    {
      name: 'ref working tree compare',
      capability: GIT_REF_WORKING_TREE_COMPARE_RUNTIME_CAPABILITY,
      message: GIT_VIEW_UPDATE_REQUIRED_MESSAGE,
      run: () => getRuntimeGitRefWorkingTreeChanges(context, OID)
    },
    {
      name: 'partial content staging',
      capability: GIT_STAGE_CONTENT_RUNTIME_CAPABILITY,
      message: 'Staging selected ranges needs a newer Orca on this host. Update Orca on that host.',
      run: () => stageRuntimeGitContent(context, 'src/app.ts', 'text')
    },
    {
      name: 'worktree list',
      capability: GIT_WORKTREE_LIST_RUNTIME_CAPABILITY,
      message: GIT_VIEW_UPDATE_REQUIRED_MESSAGE,
      run: () => listRuntimeGitWorktrees(context)
    },
    {
      name: 'contributors',
      capability: GIT_CONTRIBUTORS_RUNTIME_CAPABILITY,
      message: GIT_VIEW_UPDATE_REQUIRED_MESSAGE,
      run: () => listRuntimeGitContributors(context)
    }
  ])(
    'refuses $name without $capability and makes no RPC call',
    async ({ capability, message, run }) => {
      vi.mocked(runtimeEnvironmentCapabilityProof).mockImplementation(
        async (_environmentId, requested) => ({
          supported: requested !== capability,
          runtimeId: 'rt-old',
          pairingRevision: 2
        })
      )

      await expect(run()).rejects.toThrow(message)
      expect(callRuntimeRpc).not.toHaveBeenCalled()
    }
  )

  it('sends a member amend pinned to the proven host and an ordinary member commit to any host', async () => {
    vi.mocked(runtimeEnvironmentCapabilityProof).mockResolvedValue({
      supported: true,
      runtimeId: 'rt-1',
      pairingRevision: 4
    })
    const args = { memberRootPath: '/work/api', message: 'message', expectedStatus: 'token' }

    await commitTaskFolderMember(memberRoute, { ...args, amend: true })
    expect(callRuntimeRpc).toHaveBeenLastCalledWith(
      context.target,
      'git.taskFolderCommitMember',
      { worktree: 'id:wt-1', ...args, amend: true },
      {
        timeoutMs: 30_000,
        responseTimeoutMs: GIT_WRITE_RPC_RESPONSE_TIMEOUT_MS,
        expectedEnvironmentRuntimeId: 'rt-1',
        expectedEnvironmentPairingRevision: 4
      }
    )

    vi.mocked(runtimeEnvironmentCapabilityProof).mockClear()
    await commitTaskFolderMember(memberRoute, args)
    expect(runtimeEnvironmentCapabilityProof).not.toHaveBeenCalled()
    expect(callRuntimeRpc).toHaveBeenLastCalledWith(
      context.target,
      'git.taskFolderCommitMember',
      { worktree: 'id:wt-1', ...args },
      { timeoutMs: 30_000, responseTimeoutMs: GIT_WRITE_RPC_RESPONSE_TIMEOUT_MS }
    )
  })

  it('reports range staging unavailable for a host without stageContent', async () => {
    vi.mocked(runtimeEnvironmentCapabilityProof).mockResolvedValue({
      supported: false,
      runtimeId: 'rt-old',
      pairingRevision: 2
    })

    await expect(runtimeGitTargetCanStageContent(context.target)).resolves.toBe(false)
    expect(callRuntimeRpc).not.toHaveBeenCalled()
  })

  it('drops authorExact for a host that supports filters but not exact author matching', async () => {
    vi.mocked(runtimeEnvironmentCapabilityProof).mockResolvedValue({
      supported: true,
      runtimeId: 'rt-1',
      pairingRevision: 4
    })
    vi.mocked(runtimeEnvironmentSupportsCapability).mockImplementation(
      async (_environmentId, capability) => capability !== 'git.history.authorExact.v1'
    )
    callRuntimeRpc.mockResolvedValue(HISTORY)

    await getRuntimeGitHistory(context, { author: 'Ada <ada@example.com>', authorExact: true })

    expect(callRuntimeRpc).toHaveBeenCalledTimes(1)
    const [, method, params, options] = callRuntimeRpc.mock.calls[0]!
    expect(method).toBe('git.history')
    expect(params).toMatchObject({
      worktree: 'id:wt-1',
      author: 'Ada <ada@example.com>'
    })
    expect(params).not.toHaveProperty('authorExact')
    expect(options).toMatchObject({
      timeoutMs: 130_000,
      expectedEnvironmentRuntimeId: 'rt-1',
      expectedEnvironmentPairingRevision: 4
    })
  })
})
