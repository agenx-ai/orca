import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import {
  readFolderRepoRefsRevision,
  subscribeFolderRepoRefs
} from '@/components/right-sidebar/source-control/folder/folder-repo-refs-invalidation'
import type {
  GitStatusResult,
  GitUpstreamStatus
} from '../../../../../../shared/git/status/git-status-types'
import { refreshGitStatusForWorktree } from '@/components/right-sidebar/source-control/sync/git-status-refresh'
import { SyncRequiresReviewError } from '@/lib/source-control/remote/source-control-remote-error'
import { createEditorStore, flushAsyncRemoteRefresh } from '../editor-slice-test-harness'

const getStatus = vi.fn()
const getUpstream = vi.fn()
const push = vi.fn()
const pull = vi.fn()
const fetchGit = vi.fn()
const fastForward = vi.fn()
const rebase = vi.fn()
vi.mock('@/runtime/source-control/git/runtime-git-status-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRuntimeGitStatus: (...args: unknown[]) => getStatus(...args)
}))
vi.mock('@/runtime/source-control/git/runtime-git-sync-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRuntimeGitUpstreamStatus: (...args: unknown[]) => getUpstream(...args),
  pushRuntimeGit: (...args: unknown[]) => push(...args),
  pullRuntimeGit: (...args: unknown[]) => pull(...args),
  fetchRuntimeGit: (...args: unknown[]) => fetchGit(...args),
  fastForwardRuntimeGit: (...args: unknown[]) => fastForward(...args),
  rebaseRuntimeGitFromBase: (...args: unknown[]) => rebase(...args)
}))

const target = { kind: 'local' } as const

beforeEach(() => {
  getStatus.mockReset()
  getUpstream.mockReset()
  push.mockReset()
  pull.mockReset()
  fetchGit.mockReset()
  fastForward.mockReset()
  rebase.mockReset()
  push.mockResolvedValue(undefined)
  pull.mockResolvedValue({})
  fetchGit.mockResolvedValue(undefined)
  fastForward.mockResolvedValue({})
  rebase.mockResolvedValue({})
  getUpstream.mockResolvedValue(upstream(0))
})

function upstream(ahead: number): GitUpstreamStatus {
  return { hasUpstream: true, upstreamName: 'origin/x', ahead, behind: 0 }
}

function statusWithAhead(ahead: number): GitStatusResult {
  return {
    head: 'h',
    branch: 'x',
    entries: [{ path: 'a.ts', status: 'modified', area: 'unstaged' }],
    conflictOperation: 'unknown',
    upstreamStatus: upstream(ahead)
  }
}

function startStatusPoll(store: ReturnType<typeof createEditorStore>, worktreeId: string) {
  const { promise, resolve: finishStatus } = Promise.withResolvers<GitStatusResult>()
  getStatus.mockReturnValueOnce(promise)
  const setGitStatus = vi.fn()
  const poll = refreshGitStatusForWorktree({
    target,
    ownerHostId: null,
    worktreeId,
    worktreePath: '/repo',
    deps: {
      setGitStatus,
      updateWorktreeGitIdentity: vi.fn(),
      setUpstreamStatus: store.getState().setUpstreamStatus,
      fetchUpstreamStatus: store.getState().fetchUpstreamStatus
    }
  })
  return { poll, finishStatus, setGitStatus }
}

describe('upstream refresh after a remote mutation', () => {
  it('keeps the post-push ahead count when a poll that started before the push lands last', async () => {
    const store = createEditorStore()
    const { poll, finishStatus, setGitStatus } = startStatusPoll(store, 'wt-1')
    push.mockResolvedValue(undefined)
    getUpstream.mockResolvedValue(upstream(0))

    await store
      .getState()
      .pushBranch('wt-1', '/repo', false, undefined, undefined, { runtimeTarget: target })
    await flushAsyncRemoteRefresh()
    expect(store.getState().remoteStatusesByWorktree['wt-1']).toEqual(upstream(0))

    finishStatus(statusWithAhead(1))
    await poll

    expect(store.getState().remoteStatusesByWorktree['wt-1']).toEqual(upstream(0))
    // The push moved no files, so the poll's file status still lands.
    expect(setGitStatus).toHaveBeenCalledWith('wt-1', statusWithAhead(1), {
      target,
      connectionId: null
    })
  })

  it('pushes a reviewed Task Folder member through its own push, then refreshes upstream', async () => {
    const store = createEditorStore()
    const reviewedPush = vi.fn(async () => {})

    await store.getState().pushBranch('wt-1', '/repo', false, undefined, undefined, {
      runtimeTarget: target,
      reviewedPush
    })
    await flushAsyncRemoteRefresh()

    expect(reviewedPush).toHaveBeenCalledTimes(1)
    expect(push).not.toHaveBeenCalled()
    expect(store.getState().remoteStatusesByWorktree['wt-1']).toEqual(upstream(0))
  })

  const nestedTarget = createFolderNestedGitSelector('folder:multi-actions', 'target')
  const nestedOther = createFolderNestedGitSelector('folder:multi-actions', 'other')
  const actions = [
    [
      'push',
      (store: ReturnType<typeof createEditorStore>) =>
        store.getState().pushBranch(nestedTarget, '/repo/target', false, undefined, undefined, {
          runtimeTarget: target
        })
    ],
    [
      'pull',
      (store: ReturnType<typeof createEditorStore>) =>
        store.getState().pullBranch(nestedTarget, '/repo/target', undefined, undefined, {
          runtimeTarget: target
        })
    ],
    [
      'fast-forward',
      (store: ReturnType<typeof createEditorStore>) =>
        store.getState().fastForwardBranch(nestedTarget, '/repo/target', undefined, undefined, {
          runtimeTarget: target
        })
    ],
    [
      'fetch',
      (store: ReturnType<typeof createEditorStore>) =>
        store.getState().fetchBranch(nestedTarget, '/repo/target', undefined, undefined, {
          runtimeTarget: target
        })
    ],
    [
      'sync',
      (store: ReturnType<typeof createEditorStore>) =>
        store.getState().syncBranch(nestedTarget, '/repo/target', undefined, undefined, {
          runtimeTarget: target
        })
    ],
    [
      'rebase',
      (store: ReturnType<typeof createEditorStore>) =>
        store
          .getState()
          .rebaseFromBase(nestedTarget, '/repo/target', 'main', undefined, undefined, {
            runtimeTarget: target
          })
    ]
  ] as const

  it.each(actions)(
    'notifies only the target nested repo once after a successful %s',
    async (_name, run) => {
      const store = createEditorStore()
      const targetBefore = readFolderRepoRefsRevision(nestedTarget)
      const otherBefore = readFolderRepoRefsRevision(nestedOther)
      const notifications = vi.fn()
      const unsubscribe = subscribeFolderRepoRefs(notifications)
      try {
        await run(store)
        await flushAsyncRemoteRefresh()
      } finally {
        unsubscribe()
      }
      expect(readFolderRepoRefsRevision(nestedTarget)).toBe(targetBefore + 1)
      expect(readFolderRepoRefsRevision(nestedOther)).toBe(otherBefore)
      expect(notifications).toHaveBeenCalledTimes(1)
    }
  )

  it.each(actions)('does not notify any repo when %s fails', async (_name, run) => {
    const failure = new Error('remote rejected')
    push.mockRejectedValue(failure)
    pull.mockRejectedValue(failure)
    fetchGit.mockRejectedValue(failure)
    fastForward.mockRejectedValue(failure)
    rebase.mockRejectedValue(failure)
    const store = createEditorStore()
    const targetBefore = readFolderRepoRefsRevision(nestedTarget)
    const otherBefore = readFolderRepoRefsRevision(nestedOther)
    const notifications = vi.fn()
    const unsubscribe = subscribeFolderRepoRefs(notifications)
    try {
      await expect(run(store)).rejects.toThrow('remote rejected')
      await flushAsyncRemoteRefresh()
    } finally {
      unsubscribe()
    }
    expect(readFolderRepoRefsRevision(nestedTarget)).toBe(targetBefore)
    expect(readFolderRepoRefsRevision(nestedOther)).toBe(otherBefore)
    expect(notifications).not.toHaveBeenCalled()
  })

  it.each([
    { ...upstream(1), behind: 1, behindCommitsArePatchEquivalent: true },
    { ...upstream(1), behind: 1, behindCommitsArePatchEquivalent: false, hasPatchIdCollision: true }
  ])(
    'stops sync before pulling or pushing and keeps the comparison when an older poll lands last (%o)',
    async (diverged) => {
      const store = createEditorStore()
      const worktreeId = 'wt-diverged'
      const previous = { ...upstream(0), behind: 1 }
      store.getState().setUpstreamStatus(worktreeId, previous)
      const { poll, finishStatus, setGitStatus } = startStatusPoll(store, worktreeId)
      getUpstream.mockResolvedValueOnce(diverged)
      push.mockClear()
      pull.mockClear()

      const sync = store.getState().syncBranch(worktreeId, '/repo', undefined, undefined, {
        runtimeTarget: target
      })
      await expect(sync).rejects.toBeInstanceOf(SyncRequiresReviewError)

      expect(pull).not.toHaveBeenCalled()
      expect(push).not.toHaveBeenCalled()
      expect(store.getState().remoteStatusesByWorktree[worktreeId]).toEqual(diverged)
      expect(store.getState().isRemoteOperationActive).toBe(false)

      const stale = { ...statusWithAhead(0), upstreamStatus: previous }
      finishStatus(stale)
      await poll
      expect(setGitStatus).toHaveBeenCalledWith(worktreeId, stale, {
        target,
        connectionId: null
      })
      expect(store.getState().remoteStatusesByWorktree[worktreeId]).toEqual(diverged)
    }
  )

  it('preserves exact-verified patch equivalence across fast polls only while both tips match', () => {
    const store = createEditorStore()
    const worktreeId = 'wt-fast-preserve'
    const verified: GitUpstreamStatus = {
      ...upstream(1),
      behind: 1,
      behindCommitsArePatchEquivalent: true,
      headOid: 'h1',
      upstreamOid: 'u1'
    }
    store.getState().setUpstreamStatus(worktreeId, verified)

    store.getState().setUpstreamStatus(worktreeId, {
      ...upstream(1),
      behind: 1,
      headOid: 'h1',
      upstreamOid: 'u1'
    })
    expect(store.getState().remoteStatusesByWorktree[worktreeId]).toEqual(verified)

    store.getState().setUpstreamStatus(worktreeId, {
      ...upstream(1),
      behind: 1,
      headOid: 'h2',
      upstreamOid: 'u1'
    })
    expect(
      store.getState().remoteStatusesByWorktree[worktreeId]?.behindCommitsArePatchEquivalent
    ).toBeUndefined()
  })
})
