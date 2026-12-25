// @vitest-environment happy-dom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { SourceControlScope } from '../../panel/worktree-scope'
import type { ScmRepo, ScmRepoSummary } from '../repos/scm-repo-types'

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(async () => true),
  abortMerge: vi.fn(async () => {}),
  abortRebase: vi.fn(async () => {}),
  undoCommit: vi.fn(async () => {}),
  upstreamStatus: vi.fn(async () => ({ hasUpstream: false, ahead: 0, behind: 0 })),
  requireHeadMovable: vi.fn(async () => {})
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn()
  }
}))

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => mocks.confirm
}))

vi.mock('@/runtime/source-control/git/runtime-git-sync-client', () => ({
  abortRuntimeGitMerge: mocks.abortMerge,
  abortRuntimeGitRebase: mocks.abortRebase,
  getRuntimeGitUpstreamStatus: mocks.upstreamStatus
}))

vi.mock('@/runtime/source-control/git/runtime-git-ref-actions-client', () => ({
  undoRuntimeGitCommit: mocks.undoCommit,
  renameRuntimeGitBranch: vi.fn(async () => {})
}))

vi.mock('@/runtime/source-control/git/runtime-git-branch-client', () => ({
  switchRuntimeGitBranch: vi.fn(async () => {})
}))

vi.mock('@/runtime/source-control/git/runtime-git-remote-client', () => ({
  addRuntimeGitRemote: vi.fn(async () => {})
}))

vi.mock('@/runtime/source-control/git/runtime-git-stash-client', () => ({
  applyRuntimeGitStash: vi.fn(async () => {}),
  createRuntimeGitStash: vi.fn(async () => {})
}))

vi.mock('@/runtime/source-control/git/runtime-git-tag-client', () => ({
  createRuntimeGitTag: vi.fn(async () => {})
}))

vi.mock('@/runtime/source-control/folder-repos/folder-repos-client', () => ({
  excludeFolderNestedRepo: vi.fn(async () => {})
}))

vi.mock('@/components/right-sidebar/source-control/scm/repos/scm-repo-head-move-blocker', () => ({
  requireScmRepoHeadMovable: mocks.requireHeadMovable
}))

import {
  TaskFolderMemberReviewContext,
  type TaskFolderMemberReviewValue
} from '../../panel/task-folder-member-review-context'
import { useRepositoryActions } from './use-repository-actions'

function makeRepo(name: string): ScmRepo {
  return {
    key: `local::nested:${name}`,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: `wt-${name}`,
    worktreePath: `/workspace/${name}`,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name,
    pathLabel: name,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: { relativePath: name, displayName: name, depth: 1, branch: 'main' },
    initialBranch: 'main'
  }
}

function makeSummary(overrides: Partial<ScmRepoSummary> = {}): ScmRepoSummary {
  return {
    branch: 'main',
    detached: false,
    head: '3333333333333333333333333333333333333333',
    ahead: 0,
    behind: 0,
    hasUpstream: false,
    changeCount: 1,
    stagedCount: 1,
    workingTreeCount: 0,
    conflictCount: 0,
    operation: 'unknown',
    readError: null,
    huge: false,
    statusKnown: true,
    ...overrides
  }
}

function memberReview(
  memberRootPath: string,
  onPanelMutation: () => void
): TaskFolderMemberReviewValue {
  return {
    memberRootPath,
    onPanelMutation,
    commit: vi.fn(),
    push: vi.fn(),
    refreshAndPush: vi.fn()
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.confirm.mockResolvedValue(true)
  mocks.upstreamStatus.mockResolvedValue({ hasUpstream: false, ahead: 0, behind: 0 })
})

afterEach(() => {
  cleanup()
})

describe('repository row actions', () => {
  it.each([
    { reviewed: '/workspace/member', order: ['reviewed status', 'refresh'] },
    { reviewed: '/workspace/other', order: ['refresh'] }
  ])('moves only its own reviewed status before refreshing ($reviewed)', async (row) => {
    const order: string[] = []
    const onPanelMutation = () => void order.push('reviewed status')
    const refreshRepo = async () => void order.push('refresh')
    const repo = makeRepo('member')
    const review = memberReview(row.reviewed, onPanelMutation)
    const { result } = renderHook(
      () => useRepositoryActions({ repo, folder: null, refreshRepo, onExcluded: vi.fn() }),
      {
        wrapper: ({ children }) => (
          <TaskFolderMemberReviewContext.Provider value={review}>
            {children}
          </TaskFolderMemberReviewContext.Provider>
        )
      }
    )

    await act(() => result.current.undoCommit(makeSummary()))

    expect(order).toEqual(row.order)
  })

  it('confirms and aborts a paused rebase through the target repo context, then refreshes it', async () => {
    const repo = makeRepo('rebase-repo')
    const refreshRepo = vi.fn(async () => {})
    const onExcluded = vi.fn()
    const { result } = renderHook(() =>
      useRepositoryActions({ repo, folder: null, refreshRepo, onExcluded })
    )

    await act(async () => {
      await result.current.abortOperation('rebase')
    })

    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Abort rebase?',
        confirmLabel: 'Abort rebase',
        confirmVariant: 'destructive'
      })
    )
    expect(mocks.abortRebase).toHaveBeenCalledTimes(1)
    expect(mocks.abortRebase).toHaveBeenCalledWith({
      target: repo.target,
      worktreeId: repo.worktreeId,
      worktreePath: repo.worktreePath
    })
    expect(mocks.abortMerge).not.toHaveBeenCalled()
    expect(refreshRepo).toHaveBeenCalledWith(repo.key)
  })

  it('confirms and aborts a paused merge, and does nothing when the confirmation is cancelled', async () => {
    const repo = makeRepo('merge-repo')
    const refreshRepo = vi.fn(async () => {})
    const { result } = renderHook(() =>
      useRepositoryActions({ repo, folder: null, refreshRepo, onExcluded: vi.fn() })
    )

    await act(async () => {
      await result.current.abortOperation('merge')
    })

    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Abort merge?',
        confirmLabel: 'Abort merge',
        confirmVariant: 'destructive'
      })
    )
    expect(mocks.abortMerge).toHaveBeenCalledWith({
      target: repo.target,
      worktreeId: repo.worktreeId,
      worktreePath: repo.worktreePath
    })
    expect(mocks.abortRebase).not.toHaveBeenCalled()
    expect(refreshRepo).toHaveBeenCalledWith(repo.key)

    mocks.confirm.mockResolvedValueOnce(false)
    await act(async () => {
      await result.current.abortOperation('merge')
    })

    expect(mocks.abortMerge).toHaveBeenCalledTimes(1)
    expect(refreshRepo).toHaveBeenCalledTimes(1)
  })

  it('undoes the target repo HEAD commit through its checkout context and refreshes that repo', async () => {
    const repo = makeRepo('undo-repo')
    const summary = makeSummary()
    const refreshRepo = vi.fn(async () => {})
    const { result } = renderHook(() =>
      useRepositoryActions({ repo, folder: null, refreshRepo, onExcluded: vi.fn() })
    )

    await act(async () => {
      await result.current.undoCommit(summary)
    })

    expect(mocks.upstreamStatus).toHaveBeenCalledWith(
      {
        target: repo.target,
        worktreeId: repo.worktreeId,
        worktreePath: repo.worktreePath
      },
      undefined
    )
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.requireHeadMovable).toHaveBeenCalledWith(expect.any(Function), repo)
    expect(mocks.undoCommit).toHaveBeenCalledTimes(1)
    expect(mocks.undoCommit).toHaveBeenCalledWith(
      {
        target: repo.target,
        worktreeId: repo.worktreeId,
        worktreePath: repo.worktreePath
      },
      summary.head
    )
    expect(refreshRepo).toHaveBeenCalledWith(repo.key)
  })

  it('asks before undoing a commit that may be on the upstream branch', async () => {
    const repo = makeRepo('undo-pushed-repo')
    const summary = makeSummary()
    const refreshRepo = vi.fn(async () => {})
    mocks.upstreamStatus.mockResolvedValue({ hasUpstream: true, ahead: 0, behind: 0 })
    const { result } = renderHook(() =>
      useRepositoryActions({ repo, folder: null, refreshRepo, onExcluded: vi.fn() })
    )

    await act(async () => {
      await result.current.undoCommit(summary)
    })

    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Undo a pushed commit?',
        confirmLabel: 'Undo Last Commit',
        confirmVariant: 'destructive'
      })
    )
    expect(mocks.undoCommit).toHaveBeenCalledWith(
      {
        target: repo.target,
        worktreeId: repo.worktreeId,
        worktreePath: repo.worktreePath
      },
      summary.head
    )
  })

  it('offers unnesting for a project group member but not for a Task Folder member', () => {
    const worktree = makeWorktree({ id: 'wt-api', repoId: 'repo-api', path: '/workspace/api' })
    const scope: SourceControlScope = {
      worktreeId: worktree.id,
      repoId: worktree.repoId,
      executionHostId: 'local',
      attachedAt: 0,
      placementWorkspaceId: 'wt-task',
      worktree,
      repo: { id: 'repo-api', path: '/src/api', displayName: 'api', badgeColor: '', addedAt: 0 }
    }
    const actionsFor = (owner: SourceControlScope) =>
      renderHook(() =>
        useRepositoryActions({
          repo: { ...makeRepo('api'), origin: 'owner', nested: null, scope: owner },
          folder: null,
          refreshRepo: async () => {},
          onExcluded: () => {}
        })
      ).result.current

    expect(actionsFor(scope).removeFromParent).not.toBeNull()
    expect(actionsFor({ ...scope, presentation: 'panel' }).removeFromParent).toBeNull()
  })
})
