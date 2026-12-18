import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GIT_WRITE_RPC_RESPONSE_TIMEOUT_MS } from '../../../../../shared/git/commands/git-write-rpc-timeout'
import { GIT_STAGE_WORKTREE_SCOPE_UNSUPPORTED_MESSAGE } from '../../../../../shared/git/paths/git-stage-worktree-scope'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import type { RuntimeRpcResponse } from '../../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import {
  GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_COMMIT_AMEND_UPDATE_REQUIRED_MESSAGE,
  GIT_STAGE_CONTENT_FILTERED_MESSAGE
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'

type FakeCallOptions = {
  timeoutMs?: number
  responseTimeoutMs?: number
}

type RecordedHostCall = {
  method: string
  params: unknown
  options: FakeCallOptions | undefined
}

type FakeHostHandler = (
  params: unknown,
  options: FakeCallOptions | undefined
) => RuntimeRpcResponse<unknown> | Promise<RuntimeRpcResponse<unknown>>

const WORKTREE_PATH = '/srv/workspace/app'
const WORKTREE_ID = 'repo-1::/srv/workspace/app'
const WORKTREE_SELECTOR = `id:${WORKTREE_ID}`
const BASE_OID = '1'.repeat(40)
const TIP_OID = '2'.repeat(40)

type FakeSessionState = {
  activeEnvironment: { id: string; name: string; runtimeId: string; createdAt: number }
  activeClient: {
    connectionEpoch: number
    call: (
      method: string,
      params?: unknown,
      options?: FakeCallOptions
    ) => Promise<RuntimeRpcResponse<unknown>>
  } | null
  cachedDetectedWorktrees: { loadedAt: number; worktrees: unknown[] } | null
}

const { sessionState, recordedCalls, hostHandlers, client } = vi.hoisted(() => {
  const calls: RecordedHostCall[] = []
  const handlers = new Map<string, FakeHostHandler>()
  const state: FakeSessionState = {
    activeEnvironment: { id: 'env-1', name: 'Server 1', runtimeId: 'rt-1', createdAt: 1 },
    activeClient: null,
    cachedDetectedWorktrees: null
  }
  const fakeClient = {
    connectionEpoch: 1,
    call: async (
      method: string,
      params?: unknown,
      options?: FakeCallOptions
    ): Promise<RuntimeRpcResponse<unknown>> => {
      calls.push({ method, params, options })
      const handler = handlers.get(method)
      if (!handler) {
        return {
          id: `call-${calls.length}`,
          ok: false,
          error: { code: 'method_not_found', message: `Unhandled fake host method: ${method}` },
          _meta: { runtimeId: 'rt-1' }
        }
      }
      return handler(params, options)
    }
  }
  state.activeClient = fakeClient
  return {
    sessionState: state,
    recordedCalls: calls,
    hostHandlers: handlers,
    client: fakeClient
  }
})

vi.mock('../../runtime/client/web-runtime-session', () => ({
  webRuntimeState: sessionState,
  getClientForEnvironment: () => client,
  manuallyDisconnectedEnvironmentIds: new Set<string>(),
  manuallyDisconnectedResponse: () => ({
    id: 'runtime.manualDisconnect',
    ok: false,
    error: { code: 'runtime_manually_disconnected', message: 'disconnected' },
    _meta: { runtimeId: 'rt-1' }
  }),
  requireActiveEnvironment: () => sessionState.activeEnvironment,
  assertActiveEnvironment: (environmentId: string) => {
    if (sessionState.activeEnvironment.id !== environmentId) {
      throw new Error('The paired Orca server changed while the request was in progress.')
    }
  },
  resolveEnvironment: () => sessionState.activeEnvironment,
  runtimeCallQueuePool: { enqueue: (_id: string, _method: string, run: () => unknown) => run() },
  updateEnvironmentFromResponse: () => {},
  observeWebRuntimeStatus: vi.fn()
}))

import { createGitApi } from './web-git-api'

function okResponse(result: unknown, id = 'ok'): RuntimeRpcResponse<unknown> {
  return { id, ok: true, result, _meta: { runtimeId: 'rt-1' } }
}

function registerWorktreeCatalog(capabilities: readonly RuntimeCapability[] = []): void {
  hostHandlers.set('status.get', () =>
    okResponse({
      runtimeId: 'rt-1',
      capabilities: [...capabilities]
    })
  )
  hostHandlers.set('repo.list', () =>
    okResponse({
      repos: [
        {
          id: 'repo-1',
          path: WORKTREE_PATH,
          displayName: 'app',
          badgeColor: 'gray',
          addedAt: 1,
          kind: 'git'
        }
      ]
    })
  )
  hostHandlers.set('worktree.detectedList', () =>
    okResponse({
      repoId: 'repo-1',
      authoritative: true,
      source: 'git',
      worktrees: [
        {
          id: WORKTREE_ID,
          repoId: 'repo-1',
          path: WORKTREE_PATH,
          head: TIP_OID,
          branch: 'refs/heads/main',
          isBare: false,
          isMainWorktree: true,
          displayName: 'app',
          comment: '',
          linkedIssue: null,
          linkedPR: null,
          isArchived: false,
          isUnread: false,
          isPinned: false,
          sortOrder: 0,
          lastActivityAt: 1,
          ownership: 'orca-managed',
          selectedCheckout: true,
          visible: true
        }
      ]
    })
  )
}

function gitCalls(): RecordedHostCall[] {
  return recordedCalls.filter((entry) => entry.method.startsWith('git.'))
}

beforeEach(() => {
  recordedCalls.length = 0
  hostHandlers.clear()
  sessionState.activeEnvironment = {
    id: 'env-1',
    name: 'Server 1',
    runtimeId: 'rt-1',
    createdAt: 1
  }
  sessionState.cachedDetectedWorktrees = null
  registerWorktreeCatalog()
})

describe('web preload Git mutation RPC bridge', () => {
  it('routes stageContent, staging, conflict resolution, and scoped/bulk mutations with worktree-relative file paths', async () => {
    const discardReceipt = { discardedStagedPaths: ['src/staged.ts'] }
    hostHandlers.set('git.stageContent', () => okResponse({ ok: true }))
    hostHandlers.set('git.stage', () => okResponse({ ok: true }))
    hostHandlers.set('git.unstage', () => okResponse({ ok: true }))
    hostHandlers.set('git.discard', () => okResponse({ ok: true }))
    hostHandlers.set('git.resolveConflict', () => okResponse({ ok: true }))
    hostHandlers.set('git.bulkStage', (params) => {
      if (typeof params === 'object' && params !== null && 'scope' in params) {
        return okResponse({ stagedScope: params.scope })
      }
      return okResponse({ ok: true })
    })
    hostHandlers.set('git.bulkUnstage', () => okResponse({ ok: true }))
    hostHandlers.set('git.bulkDiscard', () => okResponse(discardReceipt))

    const api = createGitApi()
    const stagedText = 'export const a = 1\n// selected hunk\n'

    await expect(
      api.stageContent({
        worktreePath: WORKTREE_PATH,
        filePath: `${WORKTREE_PATH}/src/hunk.ts`,
        content: stagedText
      })
    ).resolves.toBeUndefined()
    await api.stage({ worktreePath: WORKTREE_PATH, filePath: `${WORKTREE_PATH}/src/a.ts` })
    await api.unstage({ worktreePath: WORKTREE_PATH, filePath: `${WORKTREE_PATH}/src/a.ts` })
    await api.resolveConflict({
      worktreePath: WORKTREE_PATH,
      filePath: `${WORKTREE_PATH}/src/conflict.ts`,
      resolution: 'mark_resolved'
    })
    await api.bulkStage({ worktreePath: WORKTREE_PATH, filePaths: ['src/a.ts', 'src/b.ts'] })
    await api.bulkStage({
      worktreePath: WORKTREE_PATH,
      filePaths: ['src/a.ts'],
      scope: 'tracked'
    })
    await api.bulkUnstage({ worktreePath: WORKTREE_PATH, filePaths: ['src/a.ts'] })
    await expect(
      api.bulkDiscard({
        worktreePath: WORKTREE_PATH,
        filePaths: [],
        stagedPaths: ['src/staged.ts']
      })
    ).resolves.toEqual(discardReceipt)
    await expect(
      api.bulkDiscard({
        worktreePath: WORKTREE_PATH,
        filePaths: [`${WORKTREE_PATH}/src/d1.ts`, `${WORKTREE_PATH}/src/d2.ts`]
      })
    ).resolves.toBeUndefined()

    expect(gitCalls().map(({ method, params }) => ({ method, params }))).toEqual([
      {
        method: 'git.stageContent',
        params: { worktree: WORKTREE_SELECTOR, filePath: 'src/hunk.ts', content: stagedText }
      },
      { method: 'git.stage', params: { worktree: WORKTREE_SELECTOR, filePath: 'src/a.ts' } },
      { method: 'git.unstage', params: { worktree: WORKTREE_SELECTOR, filePath: 'src/a.ts' } },
      {
        method: 'git.resolveConflict',
        params: {
          worktree: WORKTREE_SELECTOR,
          filePath: 'src/conflict.ts',
          resolution: 'mark_resolved'
        }
      },
      {
        method: 'git.bulkStage',
        params: { worktree: WORKTREE_SELECTOR, filePaths: ['src/a.ts', 'src/b.ts'] }
      },
      {
        method: 'git.bulkStage',
        params: { worktree: WORKTREE_SELECTOR, filePaths: [], scope: 'tracked' }
      },
      {
        method: 'git.bulkUnstage',
        params: { worktree: WORKTREE_SELECTOR, filePaths: ['src/a.ts'] }
      },
      {
        method: 'git.bulkDiscard',
        params: { worktree: WORKTREE_SELECTOR, filePaths: [], stagedPaths: ['src/staged.ts'] }
      },
      { method: 'git.discard', params: { worktree: WORKTREE_SELECTOR, filePath: 'src/d1.ts' } },
      { method: 'git.discard', params: { worktree: WORKTREE_SELECTOR, filePath: 'src/d2.ts' } }
    ])

    // Older host strips scope and omits receipt: bulkStage must refuse instead of reporting success.
    hostHandlers.set('git.bulkStage', () => okResponse({ ok: true }))
    await expect(
      api.bulkStage({ worktreePath: WORKTREE_PATH, filePaths: ['src/a.ts'], scope: 'all' })
    ).rejects.toThrow(GIT_STAGE_WORKTREE_SCOPE_UNSUPPORTED_MESSAGE)

    // Host refusal on stageContent (e.g. clean/smudge filter) propagates verbatim.
    hostHandlers.set('git.stageContent', () => ({
      id: 'filtered',
      ok: false,
      error: { code: 'git_error', message: GIT_STAGE_CONTENT_FILTERED_MESSAGE },
      _meta: { runtimeId: 'rt-1' }
    }))
    await expect(
      api.stageContent({
        worktreePath: WORKTREE_PATH,
        filePath: `${WORKTREE_PATH}/src/filtered.ts`,
        content: 'filtered'
      })
    ).rejects.toThrow(GIT_STAGE_CONTENT_FILTERED_MESSAGE)
  })

  it('forwards sync, branch, rebase, merge, and commit action RPCs with expected params, timeouts, and return shapes', async () => {
    registerWorktreeCatalog([GIT_COMMIT_AMEND_RUNTIME_CAPABILITY])
    const pushTarget = { remoteName: 'origin', branchName: 'feat/x' }
    const expectedUpstream = { owner: 'upstream-org', repo: 'app' }
    const rebaseStop = { head: TIP_OID, step: '1/2', incarnation: 'inc-1' }
    const forkSyncResult = {
      status: 'synced' as const,
      originRemote: 'origin',
      upstreamRemote: 'upstream',
      branchName: 'main',
      ahead: 0,
      behind: 0
    }
    const rebaseResult = { autostashConflict: false }
    const continueRebaseResult = { outcome: 'completed' as const }
    const commitOutcome = { success: true }
    const completeMergeOutcome = { success: true }
    const createBranchResult = { outcome: 'landed' as const, branch: 'feat/new', commitId: TIP_OID }
    const cherryPickResult = { outcome: 'conflicted' as const, commitId: BASE_OID }
    const revertResult = { outcome: 'landed' as const, commitId: TIP_OID }
    const sequencerContinueResult = { outcome: 'landed' as const, commitId: TIP_OID }

    hostHandlers.set('git.fetch', () => okResponse(undefined))
    hostHandlers.set('git.push', () => okResponse(undefined))
    hostHandlers.set('git.pull', () => okResponse(undefined))
    hostHandlers.set('git.fastForward', () => okResponse(undefined))
    hostHandlers.set('git.forkSync', () => okResponse(forkSyncResult))
    hostHandlers.set('git.rebaseFromBase', () => okResponse(rebaseResult))
    hostHandlers.set('git.abortMerge', () => okResponse(undefined))
    hostHandlers.set('git.completeMerge', () => okResponse(completeMergeOutcome))
    hostHandlers.set('git.abortRebase', () => okResponse(undefined))
    hostHandlers.set('git.continueRebase', () => okResponse(continueRebaseResult))
    hostHandlers.set('git.rebaseAutoStash', () => okResponse({ autoStash: true }))
    hostHandlers.set('git.commit', () => okResponse(commitOutcome))
    hostHandlers.set('git.createBranch', () => okResponse(createBranchResult))
    hostHandlers.set('git.cherryPick', () => okResponse(cherryPickResult))
    hostHandlers.set('git.revert', () => okResponse(revertResult))
    hostHandlers.set('git.sequencerContinue', () => okResponse(sequencerContinueResult))
    hostHandlers.set('git.sequencerAbort', () => okResponse(undefined))

    const api = createGitApi()

    await api.fetch({ worktreePath: WORKTREE_PATH, pushTarget })
    await api.push({ worktreePath: WORKTREE_PATH, publish: true, forceWithLease: true, pushTarget })
    await api.pull({ worktreePath: WORKTREE_PATH, pushTarget })
    await api.fastForward({ worktreePath: WORKTREE_PATH, pushTarget })
    await expect(
      api.syncFork({
        worktreePath: WORKTREE_PATH,
        expectedUpstream
      })
    ).resolves.toEqual(forkSyncResult)
    await expect(
      api.rebaseFromBase({ worktreePath: WORKTREE_PATH, baseRef: 'origin/main' })
    ).resolves.toEqual(rebaseResult)
    await api.abortMerge({ worktreePath: WORKTREE_PATH })
    await expect(api.completeMerge({ worktreePath: WORKTREE_PATH })).resolves.toEqual(
      completeMergeOutcome
    )
    await api.abortRebase({ worktreePath: WORKTREE_PATH })
    await expect(
      api.continueRebase({
        worktreePath: WORKTREE_PATH,
        action: 'continue',
        expected: rebaseStop
      })
    ).resolves.toEqual(continueRebaseResult)
    await expect(api.rebaseAutoStash({ worktreePath: WORKTREE_PATH })).resolves.toBe(true)
    await expect(
      api.commit({ worktreePath: WORKTREE_PATH, message: 'feat: initial' })
    ).resolves.toEqual(commitOutcome)
    await expect(
      api.commit({ worktreePath: WORKTREE_PATH, message: 'feat: amended', amend: true })
    ).resolves.toEqual(commitOutcome)
    await expect(
      api.createBranch({ worktreePath: WORKTREE_PATH, name: 'feat/new', startPoint: TIP_OID })
    ).resolves.toEqual(createBranchResult)
    await expect(
      api.cherryPick({ worktreePath: WORKTREE_PATH, commitId: BASE_OID })
    ).resolves.toEqual(cherryPickResult)
    await expect(api.revert({ worktreePath: WORKTREE_PATH, commitId: TIP_OID })).resolves.toEqual(
      revertResult
    )
    await expect(
      api.sequencerContinue({ worktreePath: WORKTREE_PATH, operation: 'cherry-pick' })
    ).resolves.toEqual(sequencerContinueResult)
    await api.sequencerAbort({
      worktreePath: WORKTREE_PATH,
      operation: 'revert',
      expectedRunIdentity: 'run-1'
    })

    // Legacy sequencerContinue reply without an outcome shape collapses to undefined.
    hostHandlers.set('git.sequencerContinue', () => okResponse({ ok: true }))
    await expect(
      api.sequencerContinue({ worktreePath: WORKTREE_PATH, operation: 'revert' })
    ).resolves.toBeUndefined()

    const writeOpts = { timeoutMs: undefined, responseTimeoutMs: GIT_WRITE_RPC_RESPONSE_TIMEOUT_MS }
    expect(gitCalls()).toEqual([
      {
        method: 'git.fetch',
        params: { worktree: WORKTREE_SELECTOR, pushTarget },
        options: writeOpts
      },
      {
        method: 'git.push',
        params: {
          worktree: WORKTREE_SELECTOR,
          publish: true,
          forceWithLease: true,
          pushTarget
        },
        options: writeOpts
      },
      {
        method: 'git.pull',
        params: { worktree: WORKTREE_SELECTOR, pushTarget },
        options: writeOpts
      },
      {
        method: 'git.fastForward',
        params: { worktree: WORKTREE_SELECTOR, pushTarget },
        options: writeOpts
      },
      {
        method: 'git.forkSync',
        params: {
          worktree: WORKTREE_SELECTOR,
          expectedUpstream
        },
        options: { timeoutMs: 60_000 }
      },
      {
        method: 'git.rebaseFromBase',
        params: { worktree: WORKTREE_SELECTOR, baseRef: 'origin/main' },
        options: { timeoutMs: undefined }
      },
      {
        method: 'git.abortMerge',
        params: { worktree: WORKTREE_SELECTOR },
        options: { timeoutMs: undefined }
      },
      {
        method: 'git.completeMerge',
        params: { worktree: WORKTREE_SELECTOR },
        options: writeOpts
      },
      {
        method: 'git.abortRebase',
        params: { worktree: WORKTREE_SELECTOR },
        options: { timeoutMs: undefined }
      },
      {
        method: 'git.continueRebase',
        params: {
          worktree: WORKTREE_SELECTOR,
          action: 'continue',
          expected: rebaseStop
        },
        options: { timeoutMs: 120_000 }
      },
      {
        method: 'git.rebaseAutoStash',
        params: { worktree: WORKTREE_SELECTOR },
        options: { timeoutMs: undefined }
      },
      {
        method: 'git.commit',
        params: { worktree: WORKTREE_SELECTOR, message: 'feat: initial' },
        options: writeOpts
      },
      {
        method: 'git.commit',
        params: { worktree: WORKTREE_SELECTOR, message: 'feat: amended', amend: true },
        options: writeOpts
      },
      {
        method: 'git.createBranch',
        params: { worktree: WORKTREE_SELECTOR, name: 'feat/new', startPoint: TIP_OID },
        options: { timeoutMs: undefined }
      },
      {
        method: 'git.cherryPick',
        params: { worktree: WORKTREE_SELECTOR, commitId: BASE_OID },
        options: writeOpts
      },
      {
        method: 'git.revert',
        params: { worktree: WORKTREE_SELECTOR, commitId: TIP_OID },
        options: writeOpts
      },
      {
        method: 'git.sequencerContinue',
        params: { worktree: WORKTREE_SELECTOR, operation: 'cherry-pick' },
        options: writeOpts
      },
      {
        method: 'git.sequencerAbort',
        params: {
          worktree: WORKTREE_SELECTOR,
          operation: 'revert',
          expectedRunIdentity: 'run-1'
        },
        options: { timeoutMs: undefined }
      },
      {
        method: 'git.sequencerContinue',
        params: { worktree: WORKTREE_SELECTOR, operation: 'revert' },
        options: writeOpts
      }
    ])
  })

  it('refuses commit amend when the host lacks capability or switches environment mid-probe', async () => {
    const api = createGitApi()

    // Missing amend capability rejects before calling git.commit.
    await expect(
      api.commit({ worktreePath: WORKTREE_PATH, message: 'amend', amend: true })
    ).rejects.toThrow(GIT_COMMIT_AMEND_UPDATE_REQUIRED_MESSAGE)
    expect(gitCalls()).toEqual([])

    // Environment switch during status probe rejects before calling git.commit.
    hostHandlers.set('status.get', () => {
      sessionState.activeEnvironment = {
        id: 'env-2',
        name: 'Server 2',
        runtimeId: 'rt-2',
        createdAt: 2
      }
      return okResponse({
        runtimeId: 'rt-1',
        capabilities: [GIT_COMMIT_AMEND_RUNTIME_CAPABILITY]
      })
    })
    await expect(
      api.commit({ worktreePath: WORKTREE_PATH, message: 'amend', amend: true })
    ).rejects.toThrow('The paired Orca server changed while the request was in progress.')
    expect(gitCalls()).toEqual([])
  })
})
