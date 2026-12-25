import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GIT_READ_TIMEOUT_MS,
  GitCommandTimeoutError
} from '../../../../../shared/git/commands/git-command-timeout'
import type { GitHistoryResult } from '../../../../../shared/git/history/git-history-types'

const callRuntimeRpc = vi.hoisted(() => vi.fn())

vi.mock('../../rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc
}))

vi.mock('../../rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentCapabilityProof: vi.fn(),
  runtimeEnvironmentSupportsCapability: vi.fn(),
  runtimeEnvironmentSupportsCapabilities: vi.fn()
}))

vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: vi.fn()
}))

import {
  runtimeEnvironmentCapabilityProof,
  runtimeEnvironmentSupportsCapability
} from '../../rpc/compatibility/runtime-capability-proof'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  callAbortableRuntimeEnvironment,
  RuntimeRpcDeadlineError
} from '../../rpc/calls/abortable-runtime-environment-call'
import { getRuntimeGitHistory } from './runtime-git-status-client'
import {
  listRuntimeGitContributors,
  listRuntimeGitWorktrees
} from './runtime-git-repository-view-client'

const REMOTE_CONTEXT = {
  target: { kind: 'environment' as const, environmentId: 'env-1' },
  worktreeId: 'wt-1',
  worktreePath: '/work/wt'
}

const HISTORY: GitHistoryResult = {
  items: [],
  hasIncomingChanges: false,
  hasOutgoingChanges: false,
  hasMore: false,
  limit: 50
}

function lastCallOptions(): { timeoutMs?: number } {
  const call = callRuntimeRpc.mock.calls.at(-1)
  if (!call) {
    throw new Error('callRuntimeRpc was not called')
  }
  return call[3] ?? {}
}

beforeEach(() => {
  callRuntimeRpc.mockReset()
  callRuntimeRpc.mockImplementation(async (_target: unknown, method: string) =>
    method === 'git.history' ? HISTORY : []
  )
  vi.mocked(runtimeEnvironmentCapabilityProof).mockReset().mockResolvedValue({
    supported: true,
    runtimeId: 'rt-1',
    pairingRevision: 1
  })
  vi.mocked(runtimeEnvironmentSupportsCapability).mockReset().mockResolvedValue(true)
  vi.mocked(isWebClientLocation).mockReturnValue(false)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('client Git timeouts outlast the host Git read deadline', () => {
  it('keeps filtered history and contributor client deadlines past the host Git read timeout', async () => {
    await getRuntimeGitHistory(REMOTE_CONTEXT, { path: 'src/app.ts' })
    expect(lastCallOptions().timeoutMs).toBe(GIT_READ_TIMEOUT_MS + 10_000)

    await getRuntimeGitHistory(REMOTE_CONTEXT, { ancestryPath: true })
    expect(lastCallOptions().timeoutMs).toBe(GIT_READ_TIMEOUT_MS + 10_000)

    await getRuntimeGitHistory(REMOTE_CONTEXT, { follow: true })
    expect(lastCallOptions().timeoutMs).toBe(GIT_READ_TIMEOUT_MS + 10_000)

    await getRuntimeGitHistory(REMOTE_CONTEXT, { author: 'Ada' })
    expect(lastCallOptions().timeoutMs).toBe(GIT_READ_TIMEOUT_MS + 10_000)

    await getRuntimeGitHistory(REMOTE_CONTEXT, {
      branchOnly: true,
      refs: ['1'.repeat(40)],
      baseRef: '2'.repeat(40)
    })
    expect(lastCallOptions().timeoutMs).toBe(15_000)

    await getRuntimeGitHistory(REMOTE_CONTEXT, {})
    expect(lastCallOptions().timeoutMs).toBe(15_000)

    await listRuntimeGitContributors(REMOTE_CONTEXT)
    expect(lastCallOptions().timeoutMs).toBe(GIT_READ_TIMEOUT_MS + 10_000)

    await listRuntimeGitWorktrees(REMOTE_CONTEXT)
    expect(lastCallOptions().timeoutMs).toBe(35_000)
  })

  it.each([
    {
      label: 'filtered history',
      run: async () => {
        await getRuntimeGitHistory(REMOTE_CONTEXT, { path: 'src/app.ts' })
      }
    },
    {
      label: 'contributors',
      run: async () => {
        await listRuntimeGitContributors(REMOTE_CONTEXT)
      }
    }
  ])('times the host Git read out before the client deadline for $label', async ({ run }) => {
    vi.useFakeTimers()
    let clientTimeoutMs: number | undefined
    callRuntimeRpc.mockImplementationOnce(
      async (
        _target: unknown,
        method: string,
        _params: unknown,
        options?: { timeoutMs?: number }
      ) => {
        clientTimeoutMs = options?.timeoutMs
        return method === 'git.history' ? HISTORY : []
      }
    )
    await run()
    expect(clientTimeoutMs).toBe(GIT_READ_TIMEOUT_MS + 10_000)

    vi.stubGlobal('window', {
      api: {
        runtimeEnvironments: {
          subscribe: () => new Promise(() => {}),
          cancelSubscription: async () => {}
        }
      }
    })
    const controller = new AbortController()
    let clientSettled = false
    const clientResult = callAbortableRuntimeEnvironment(
      'env-1',
      'git.history',
      {},
      clientTimeoutMs,
      controller.signal
    ).then(
      () => {
        clientSettled = true
        return 'resolved'
      },
      (error: unknown) => {
        clientSettled = true
        return error
      }
    )
    let hostSettled = false
    const hostResult = new Promise<never>((_, reject) => {
      setTimeout(() => {
        hostSettled = true
        reject(new GitCommandTimeoutError(GIT_READ_TIMEOUT_MS))
      }, GIT_READ_TIMEOUT_MS)
    }).then(
      () => 'resolved',
      (error: unknown) => error
    )

    await vi.advanceTimersByTimeAsync(GIT_READ_TIMEOUT_MS)
    expect(hostSettled).toBe(true)
    expect(await hostResult).toBeInstanceOf(GitCommandTimeoutError)
    expect(clientSettled).toBe(false)

    await vi.advanceTimersByTimeAsync(clientTimeoutMs! - GIT_READ_TIMEOUT_MS)
    expect(clientSettled).toBe(true)
    expect(await clientResult).toBeInstanceOf(RuntimeRpcDeadlineError)
  })
})
