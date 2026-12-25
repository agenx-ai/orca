import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GIT_READ_TIMEOUT_MS } from '../../../../../shared/git/commands/git-command-timeout'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import type { RuntimeRpcResponse } from '../../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import {
  GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY,
  GIT_HISTORY_AUTHOR_EXACT_RUNTIME_CAPABILITY,
  GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY,
  GIT_VIEW_UPDATE_REQUIRED_MESSAGE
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

describe('web preload Git RPC bridge', () => {
  it('forwards fixed-range history, ancestryPath, filters, exact author, refs, blame, and commitLineDiff with worktree selector', async () => {
    registerWorktreeCatalog([
      GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY,
      GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY,
      GIT_HISTORY_AUTHOR_EXACT_RUNTIME_CAPABILITY
    ])
    const refsReply = [
      { id: 'refs/heads/main', name: 'main', revision: TIP_OID, category: 'branches' as const }
    ]
    const historyReply = {
      items: [
        {
          id: TIP_OID,
          parentIds: [BASE_OID],
          subject: 'feat: range',
          message: 'feat: range',
          author: 'Alice',
          authorEmail: 'alice@example.com'
        }
      ],
      hasIncomingChanges: false,
      hasOutgoingChanges: true,
      hasMore: false,
      limit: 25
    }
    const blameReply = { kind: 'ok', lines: [] }
    const lineDiffReply = { previousOid: BASE_OID, oldLine: 'old', newLine: 'new' }
    hostHandlers.set('git.refs', () => okResponse(refsReply))
    hostHandlers.set('git.history', () => okResponse(historyReply))
    hostHandlers.set('git.blame', () => okResponse(blameReply))
    hostHandlers.set('git.commitLineDiff', () => okResponse(lineDiffReply))

    const api = createGitApi()

    await expect(api.refs({ worktreePath: WORKTREE_PATH, query: 'main' })).resolves.toEqual(
      refsReply
    )
    await expect(
      api.history({
        worktreePath: WORKTREE_PATH,
        limit: 25,
        baseRef: BASE_OID,
        refs: [TIP_OID],
        branchOnly: true,
        branchListOnly: true,
        ancestryPath: true,
        skip: 5,
        historyToken: 'tok-1',
        path: 'src/app.ts',
        follow: true,
        author: 'Alice <alice@example.com>',
        authorExact: true
      })
    ).resolves.toEqual(historyReply)
    await expect(
      api.blame({
        worktreePath: WORKTREE_PATH,
        filePath: 'src/app.ts',
        knownHeadOid: TIP_OID,
        includeWorkingTree: true,
        revision: BASE_OID
      })
    ).resolves.toEqual(blameReply)
    await expect(
      api.commitLineDiff({
        worktreePath: WORKTREE_PATH,
        oid: TIP_OID,
        path: 'src/app.ts',
        originalLine: 12
      })
    ).resolves.toEqual(lineDiffReply)

    expect(gitCalls()).toEqual([
      {
        method: 'git.refs',
        params: { worktree: WORKTREE_SELECTOR, query: 'main' },
        options: { timeoutMs: undefined }
      },
      {
        method: 'git.history',
        params: {
          worktree: WORKTREE_SELECTOR,
          limit: 25,
          baseRef: BASE_OID,
          branchOnly: true,
          branchListOnly: true,
          ancestryPath: true,
          refs: [TIP_OID],
          historyToken: 'tok-1',
          skip: 5,
          path: 'src/app.ts',
          follow: true,
          author: 'Alice <alice@example.com>',
          authorExact: true
        },
        options: { timeoutMs: GIT_READ_TIMEOUT_MS + 10_000 }
      },
      {
        method: 'git.blame',
        params: {
          worktree: WORKTREE_SELECTOR,
          filePath: 'src/app.ts',
          knownHeadOid: TIP_OID,
          includeWorkingTree: true,
          revision: BASE_OID
        },
        options: { timeoutMs: 120_000 }
      },
      {
        method: 'git.commitLineDiff',
        params: {
          worktree: WORKTREE_SELECTOR,
          oid: TIP_OID,
          path: 'src/app.ts',
          originalLine: 12
        },
        options: { timeoutMs: undefined }
      }
    ])
  })

  it('drops authorExact when the host lacks exact-author support and refuses unsupported ancestryPath or filters before calling git.history', async () => {
    const api = createGitApi()

    // Host has no history filter or ancestryPath capabilities: both must refuse before sending git.history.
    await expect(
      api.history({
        worktreePath: WORKTREE_PATH,
        baseRef: BASE_OID,
        refs: [TIP_OID],
        branchOnly: true,
        ancestryPath: true
      })
    ).rejects.toThrow(GIT_VIEW_UPDATE_REQUIRED_MESSAGE)
    await expect(
      api.history({
        worktreePath: WORKTREE_PATH,
        author: 'Alice <alice@example.com>',
        authorExact: true
      })
    ).rejects.toThrow(GIT_VIEW_UPDATE_REQUIRED_MESSAGE)
    expect(gitCalls()).toEqual([])

    // Host supports filters but predates exact-author matching: author is sent, authorExact is omitted.
    registerWorktreeCatalog([GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY])
    const fallbackReply = {
      items: [],
      hasIncomingChanges: false,
      hasOutgoingChanges: false,
      hasMore: false,
      limit: 50
    }
    hostHandlers.set('git.history', () => okResponse(fallbackReply))

    await expect(
      api.history({
        worktreePath: WORKTREE_PATH,
        author: 'Alice <alice@example.com>',
        authorExact: true
      })
    ).resolves.toEqual(fallbackReply)

    expect(gitCalls()).toEqual([
      {
        method: 'git.history',
        params: {
          worktree: WORKTREE_SELECTOR,
          limit: undefined,
          baseRef: undefined,
          branchOnly: undefined,
          branchListOnly: undefined,
          ancestryPath: undefined,
          refs: undefined,
          historyToken: undefined,
          skip: undefined,
          path: undefined,
          follow: undefined,
          author: 'Alice <alice@example.com>'
        },
        options: { timeoutMs: GIT_READ_TIMEOUT_MS + 10_000 }
      }
    ])
    expect(gitCalls()[0]?.params).not.toHaveProperty('authorExact')
  })

  it('passes worktree selector and relative file paths for status, diff, compare, and remote URL inspection RPCs', async () => {
    const statusReply = { entries: [], head: TIP_OID }
    const diffReply = { kind: 'text', originalContent: 'a', modifiedContent: 'b' }
    const branchCompareReply = { entries: [], baseRef: 'origin/main' }
    const commitCompareReply = { entries: [], commitId: TIP_OID }
    const upstreamReply = { ahead: 1, behind: 0 }
    hostHandlers.set('git.status', () => okResponse(statusReply))
    hostHandlers.set('git.diff', () => okResponse(diffReply))
    hostHandlers.set('git.branchCompare', () => okResponse(branchCompareReply))
    hostHandlers.set('git.commitCompare', () => okResponse(commitCompareReply))
    hostHandlers.set('git.upstreamStatus', () => okResponse(upstreamReply))
    hostHandlers.set('git.branchDiff', () => okResponse(diffReply))
    hostHandlers.set('git.commitDiff', () => okResponse(diffReply))
    hostHandlers.set('git.remoteFileUrl', () => okResponse('https://example.test/file#L10-L12'))
    hostHandlers.set('git.remoteCommitUrl', () => okResponse('https://example.test/commit/abc'))

    const api = createGitApi()
    const compare = {
      baseRef: 'origin/main',
      baseOid: BASE_OID,
      headOid: TIP_OID,
      mergeBase: BASE_OID
    }

    await expect(
      api.status({
        worktreePath: WORKTREE_PATH,
        includeIgnored: true,
        includeLineStats: true,
        branchLineTotalMergeBase: BASE_OID
      })
    ).resolves.toEqual(statusReply)
    await expect(
      api.diff({
        worktreePath: WORKTREE_PATH,
        filePath: `${WORKTREE_PATH}/src/mod.ts`,
        staged: true,
        compareAgainstHead: false,
        oldPath: 'src/old.ts'
      })
    ).resolves.toEqual(diffReply)
    await expect(
      api.branchCompare({
        worktreePath: WORKTREE_PATH,
        baseRef: 'origin/main',
        admissionTier: 'interactive'
      })
    ).resolves.toEqual(branchCompareReply)
    await expect(
      api.commitCompare({ worktreePath: WORKTREE_PATH, commitId: TIP_OID })
    ).resolves.toEqual(commitCompareReply)
    await expect(
      api.upstreamStatus({
        worktreePath: WORKTREE_PATH,
        pushTarget: { remoteName: 'origin', branchName: 'main' }
      })
    ).resolves.toEqual(upstreamReply)
    await expect(
      api.branchDiff({
        worktreePath: WORKTREE_PATH,
        filePath: `${WORKTREE_PATH}/src/mod.ts`,
        compare,
        oldPath: 'src/old.ts'
      })
    ).resolves.toEqual(diffReply)
    await expect(
      api.commitDiff({
        worktreePath: WORKTREE_PATH,
        filePath: `${WORKTREE_PATH}/src/mod.ts`,
        commitOid: TIP_OID,
        parentOid: BASE_OID,
        oldPath: 'src/old.ts'
      })
    ).resolves.toEqual(diffReply)
    await expect(
      api.remoteFileUrl({
        worktreePath: WORKTREE_PATH,
        relativePath: 'src/mod.ts',
        line: 10,
        endLine: 12
      })
    ).resolves.toBe('https://example.test/file#L10-L12')
    await expect(api.remoteCommitUrl({ worktreePath: WORKTREE_PATH, sha: TIP_OID })).resolves.toBe(
      'https://example.test/commit/abc'
    )

    expect(gitCalls().map(({ method, params }) => ({ method, params }))).toEqual([
      {
        method: 'git.status',
        params: {
          worktree: WORKTREE_SELECTOR,
          includeIgnored: true,
          includeLineStats: true,
          bypassEffectiveUpstreamNegativeCache: undefined,
          reuseLineStats: undefined,
          branchLineTotalMergeBase: BASE_OID
        }
      },
      {
        method: 'git.diff',
        params: {
          worktree: WORKTREE_SELECTOR,
          filePath: 'src/mod.ts',
          staged: true,
          compareAgainstHead: false,
          oldPath: 'src/old.ts'
        }
      },
      {
        method: 'git.branchCompare',
        params: {
          worktree: WORKTREE_SELECTOR,
          baseRef: 'origin/main',
          admissionTier: 'interactive'
        }
      },
      {
        method: 'git.commitCompare',
        params: { worktree: WORKTREE_SELECTOR, commitId: TIP_OID, wakeWslDistro: true }
      },
      {
        method: 'git.upstreamStatus',
        params: {
          worktree: WORKTREE_SELECTOR,
          pushTarget: { remoteName: 'origin', branchName: 'main' }
        }
      },
      {
        method: 'git.branchDiff',
        params: {
          worktree: WORKTREE_SELECTOR,
          filePath: 'src/mod.ts',
          compare,
          oldPath: 'src/old.ts'
        }
      },
      {
        method: 'git.commitDiff',
        params: {
          worktree: WORKTREE_SELECTOR,
          filePath: 'src/mod.ts',
          commitOid: TIP_OID,
          parentOid: BASE_OID,
          oldPath: 'src/old.ts'
        }
      },
      {
        method: 'git.remoteFileUrl',
        params: {
          worktree: WORKTREE_SELECTOR,
          relativePath: 'src/mod.ts',
          line: 10,
          endLine: 12,
          wakeWslDistro: true
        }
      },
      {
        method: 'git.remoteCommitUrl',
        params: { worktree: WORKTREE_SELECTOR, sha: TIP_OID, wakeWslDistro: true }
      }
    ])
  })
})
