import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY,
  GIT_VIEW_UPDATE_REQUIRED_MESSAGE
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'

const callRuntimeRpc = vi.hoisted(() => vi.fn())
const runtimeEnvironmentCapabilityProof = vi.hoisted(() => vi.fn())

vi.mock('../../rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc
}))

vi.mock('../../rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentCapabilityProof,
  runtimeEnvironmentSupportsCapability: vi.fn()
}))

vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: vi.fn(() => false)
}))

import { getRuntimeGitBranchCompare } from './runtime-git-diff-client'

const context = {
  target: { kind: 'environment' as const, environmentId: 'server-compare' },
  worktreeId: 'wt-compare',
  worktreePath: '/workspace/compare'
}

const result = {
  summary: {
    baseRef: 'feature',
    baseOid: null,
    compareRef: 'refs/heads/feature',
    headOid: null,
    mergeBase: null,
    changedFiles: 0,
    status: 'ready' as const
  },
  entries: []
}

beforeEach(() => {
  callRuntimeRpc.mockReset()
  callRuntimeRpc.mockResolvedValue(result)
  runtimeEnvironmentCapabilityProof.mockReset()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('branch compare headRef capability routing', () => {
  it('refuses to send headRef to a host without git.folder-compare.v1', async () => {
    runtimeEnvironmentCapabilityProof.mockResolvedValue({
      supported: false,
      runtimeId: 'runtime-old',
      pairingRevision: 1
    })

    await expect(
      getRuntimeGitBranchCompare(context, 'feature', 'interactive', 'refs/heads/topic')
    ).rejects.toThrow(GIT_VIEW_UPDATE_REQUIRED_MESSAGE)

    expect(runtimeEnvironmentCapabilityProof).toHaveBeenCalledWith(
      'server-compare',
      FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY
    )
    expect(callRuntimeRpc).not.toHaveBeenCalled()
  })

  it('sends headRef with the pinned capability proof only to a capable host', async () => {
    runtimeEnvironmentCapabilityProof.mockResolvedValue({
      supported: true,
      runtimeId: 'runtime-new',
      pairingRevision: 9
    })

    await getRuntimeGitBranchCompare(context, 'feature', 'interactive', 'refs/heads/topic')

    expect(callRuntimeRpc).toHaveBeenCalledTimes(1)
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      context.target,
      'git.branchCompare',
      {
        worktree: 'id:wt-compare',
        baseRef: 'feature',
        admissionTier: 'interactive',
        headRef: 'refs/heads/topic'
      },
      {
        timeoutMs: 15_000,
        expectedEnvironmentRuntimeId: 'runtime-new',
        expectedEnvironmentPairingRevision: 9
      }
    )
  })

  it('compares HEAD without probing or sending headRef when no headRef is given', async () => {
    await getRuntimeGitBranchCompare(context, 'feature')

    expect(runtimeEnvironmentCapabilityProof).not.toHaveBeenCalled()
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      context.target,
      'git.branchCompare',
      {
        worktree: 'id:wt-compare',
        baseRef: 'feature',
        admissionTier: 'interactive'
      },
      { timeoutMs: 15_000 }
    )
  })
})
