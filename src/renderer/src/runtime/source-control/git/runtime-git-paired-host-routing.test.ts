import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLinkedWorktreeGitSelector } from '../../../../../shared/git/worktrees/git-linked-worktree-selector'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { TEXT_GENERATION_CLIENT_TIMEOUT_MS } from '../../../../../shared/text-generation/text-generation-client-timeout'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import {
  runtimeEnvironmentCapabilityProof,
  runtimeEnvironmentSupportsCapability
} from '../../rpc/compatibility/runtime-capability-proof'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  generateRuntimeCommitMessage,
  generateRuntimePullRequestFields
} from './runtime-git-generation-client'
import {
  getRuntimeGitBranchCompare,
  getRuntimeGitDiff,
  getRuntimeGitRefWorkingTreeChanges,
  getRuntimeGitRefWorkingTreeDiff
} from './runtime-git-diff-client'
import {
  discardStagedRuntimeGitPaths,
  stageRuntimeGitContent
} from './runtime-git-working-tree-client'

vi.mock('../../rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: vi.fn() }))
vi.mock('../../rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentCapabilityProof: vi.fn(),
  runtimeEnvironmentSupportsCapability: vi.fn()
}))
vi.mock('@/app-shell/platform/web-client-location', () => ({ isWebClientLocation: vi.fn() }))

const NESTED_WORKTREE_ID = createFolderNestedGitSelector('folder-1::/srv/workspace', 'services/api')
const PAIRED_TARGET = { kind: 'environment' as const, environmentId: 'paired-host-1' }
const NESTED_SELECTOR = `id:${NESTED_WORKTREE_ID}`

const api = {
  git: {
    stageContent: vi.fn(),
    bulkDiscard: vi.fn(),
    generateCommitMessage: vi.fn(),
    generatePullRequestFields: vi.fn(),
    branchCompare: vi.fn(),
    diff: vi.fn(),
    branchDiff: vi.fn()
  },
  runtime: { getStatus: vi.fn() }
}

beforeEach(() => {
  vi.mocked(callRuntimeRpc).mockReset()
  vi.mocked(runtimeEnvironmentCapabilityProof).mockReset()
  vi.mocked(runtimeEnvironmentSupportsCapability).mockReset()
  vi.mocked(runtimeEnvironmentCapabilityProof).mockResolvedValue({
    supported: true,
    runtimeId: 'runtime-paired-1',
    pairingRevision: 7
  })
  vi.mocked(runtimeEnvironmentSupportsCapability).mockResolvedValue(true)
  vi.mocked(isWebClientLocation).mockReturnValue(false)
  for (const method of Object.values(api.git)) {
    method.mockReset()
  }
  vi.stubGlobal('window', { api })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('paired host Git routing with the same relative paths', () => {
  it('sends stageContent and generation only to the selected host worktree selector and repo', async () => {
    const context = {
      target: PAIRED_TARGET,
      worktreeId: NESTED_WORKTREE_ID,
      worktreePath: '/workspace/services/api'
    }

    await stageRuntimeGitContent(context, 'src/same.ts', 'selected\n')

    expect(callRuntimeRpc).toHaveBeenCalledTimes(1)
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      PAIRED_TARGET,
      'git.stageContent',
      {
        worktree: NESTED_SELECTOR,
        filePath: 'src/same.ts',
        content: 'selected\n'
      },
      {
        timeoutMs: 15_000,
        expectedEnvironmentRuntimeId: 'runtime-paired-1',
        expectedEnvironmentPairingRevision: 7
      }
    )
    expect(api.git.stageContent).not.toHaveBeenCalled()

    vi.mocked(callRuntimeRpc).mockReset()
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce({
      success: true,
      message: 'feat: same relative path'
    })
    await expect(generateRuntimeCommitMessage(context)).resolves.toEqual({
      success: true,
      message: 'feat: same relative path'
    })
    expect(callRuntimeRpc).toHaveBeenCalledTimes(1)
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      PAIRED_TARGET,
      'git.generateCommitMessage',
      {
        worktree: NESTED_SELECTOR,
        commitMessageDiscoveryHostKey: 'runtime:paired-host-1'
      },
      { timeoutMs: TEXT_GENERATION_CLIENT_TIMEOUT_MS }
    )
    expect(api.git.generateCommitMessage).not.toHaveBeenCalled()

    vi.mocked(callRuntimeRpc).mockReset()
    const fields = { base: 'main', title: 'Same path', body: 'Body', draft: false }
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce({ success: true, fields })
    await expect(
      generateRuntimePullRequestFields(context, { ...fields, title: '', body: '' })
    ).resolves.toEqual({ success: true, fields })
    expect(callRuntimeRpc).toHaveBeenCalledTimes(1)
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      PAIRED_TARGET,
      'git.generatePullRequestFields',
      {
        worktree: NESTED_SELECTOR,
        base: 'main',
        title: '',
        body: '',
        draft: false,
        commitMessageDiscoveryHostKey: 'runtime:paired-host-1'
      },
      { timeoutMs: TEXT_GENERATION_CLIENT_TIMEOUT_MS }
    )
    expect(api.git.generatePullRequestFields).not.toHaveBeenCalled()
  })
})

describe('local staged discard routing', () => {
  it.each([
    { name: 'nested repository', worktreeId: NESTED_WORKTREE_ID },
    {
      name: 'linked worktree',
      worktreeId: createLinkedWorktreeGitSelector('repo-1::/srv/app', '/srv/app-linked')
    }
  ])('sends a $name through the runtime, not the path-allowlisted IPC', async ({ worktreeId }) => {
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce({
      discardedStaged: true,
      keptWorktreePaths: ['kept.ts']
    })

    await expect(
      discardStagedRuntimeGitPaths(
        { target: { kind: 'local' }, worktreeId, worktreePath: '/srv/workspace/services/api' },
        ['kept.ts']
      )
    ).resolves.toEqual({ keptWorktreePaths: ['kept.ts'] })
    expect(callRuntimeRpc).toHaveBeenCalledExactlyOnceWith(
      { kind: 'local' },
      'git.bulkDiscard',
      { worktree: `id:${worktreeId}`, filePaths: [], stagedPaths: ['kept.ts'] },
      { timeoutMs: 15_000 }
    )
    expect(api.git.bulkDiscard).not.toHaveBeenCalled()
  })

  it('keeps an ordinary local worktree on the local IPC', async () => {
    api.git.bulkDiscard.mockResolvedValueOnce({ discardedStaged: true })

    await discardStagedRuntimeGitPaths(
      { target: { kind: 'local' }, worktreeId: 'repo-1::/srv/app', worktreePath: '/srv/app' },
      ['a.ts']
    )
    expect(api.git.bulkDiscard).toHaveBeenCalledExactlyOnceWith({
      worktreePath: '/srv/app',
      connectionId: undefined,
      filePaths: [],
      stagedPaths: ['a.ts']
    })
    expect(callRuntimeRpc).not.toHaveBeenCalled()
  })
})

describe('paired host compare and ref working tree reads', () => {
  it('reads branch compare and ref working tree files from the paired host, never local IPC', async () => {
    const context = {
      target: PAIRED_TARGET,
      worktreeId: NESTED_WORKTREE_ID,
      worktreePath: '/workspace/services/api'
    }
    const pinned = {
      timeoutMs: 15_000,
      expectedEnvironmentRuntimeId: 'runtime-paired-1',
      expectedEnvironmentPairingRevision: 7
    }

    vi.mocked(callRuntimeRpc).mockResolvedValueOnce({
      summary: { baseRef: 'refs/heads/main', compareRef: 'feature', status: 'ready' },
      entries: []
    })
    await getRuntimeGitBranchCompare(
      context,
      'refs/heads/main',
      'interactive',
      'refs/heads/feature'
    )
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      PAIRED_TARGET,
      'git.branchCompare',
      {
        worktree: NESTED_SELECTOR,
        baseRef: 'refs/heads/main',
        admissionTier: 'interactive',
        headRef: 'refs/heads/feature'
      },
      pinned
    )
    expect(api.git.branchCompare).not.toHaveBeenCalled()

    vi.mocked(callRuntimeRpc).mockReset()
    const commitOid = 'a'.repeat(40)
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce({
      commitOid,
      entries: [{ path: 'src/same.ts', status: 'modified' }]
    })
    await getRuntimeGitRefWorkingTreeChanges(context, 'main')
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      PAIRED_TARGET,
      'git.refWorkingTreeChanges',
      { worktree: NESTED_SELECTOR, ref: 'main' },
      {
        timeoutMs: 30_000,
        expectedEnvironmentRuntimeId: 'runtime-paired-1',
        expectedEnvironmentPairingRevision: 7
      }
    )

    vi.mocked(callRuntimeRpc).mockReset()
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce({
      kind: 'text',
      originalContent: 'before\n',
      modifiedContent: 'after\n',
      originalIsBinary: false,
      modifiedIsBinary: false,
      workingTreeEditable: true
    })
    await getRuntimeGitRefWorkingTreeDiff(context, {
      commitOid,
      filePath: 'src/same.ts',
      oldPath: 'src/old.ts'
    })
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      PAIRED_TARGET,
      'git.refWorkingTreeDiff',
      {
        worktree: NESTED_SELECTOR,
        commitOid,
        filePath: 'src/same.ts',
        oldPath: 'src/old.ts'
      },
      {
        timeoutMs: 30_000,
        expectedEnvironmentRuntimeId: 'runtime-paired-1',
        expectedEnvironmentPairingRevision: 7
      }
    )

    vi.mocked(callRuntimeRpc).mockReset()
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce({
      kind: 'text',
      originalContent: 'before\n',
      modifiedContent: 'after\n',
      originalIsBinary: false,
      modifiedIsBinary: false
    })
    await getRuntimeGitDiff(context, { filePath: 'src/same.ts', staged: false })
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      PAIRED_TARGET,
      'git.diff',
      { worktree: NESTED_SELECTOR, filePath: 'src/same.ts', staged: false },
      { timeoutMs: 15_000 }
    )
    expect(api.git.diff).not.toHaveBeenCalled()
    expect(api.git.branchDiff).not.toHaveBeenCalled()
    expect(api.git.branchCompare).not.toHaveBeenCalled()
  })
})
