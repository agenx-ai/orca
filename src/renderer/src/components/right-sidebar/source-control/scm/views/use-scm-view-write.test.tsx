// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScmRepo } from '../repos/scm-repo-types'

const mocks = vi.hoisted(() => ({
  readStatus: vi.fn(async () => {}),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() }
}))

vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('../repos/scm-repo-status-read', () => ({
  readScmRepoStatus: mocks.readStatus
}))

import { invalidateFolderRepoRefs } from '../../folder/folder-repo-refs-invalidation'
import { readFolderBranchCache, writeFolderBranchCommits } from '../../folder/folder-branch-cache'
import type { GitHistoryResult } from '../../../../../../../shared/git/history/git-history-types'
import {
  TaskFolderMemberReviewContext,
  type TaskFolderMemberReviewValue
} from '../../panel/task-folder-member-review-context'
import {
  markScmViewWrite,
  settleScmViewWrite,
  useScmViewWrite,
  useScmViewWriteRevision
} from './use-scm-view-write'

function makeRepo(worktreeId: string): ScmRepo {
  return {
    key: `local::${worktreeId}`,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId,
    worktreePath: `/work/${worktreeId}`,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name: worktreeId,
    pathLabel: worktreeId,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: { relativePath: worktreeId, displayName: worktreeId, depth: 1, branch: 'main' },
    initialBranch: 'main'
  }
}

const EMPTY_HISTORY: GitHistoryResult = {
  items: [],
  hasIncomingChanges: false,
  hasOutgoingChanges: false,
  hasMore: false,
  limit: 50,
  currentRef: { id: 'refs/heads/main', name: 'main', revision: 'head', category: 'branches' }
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
})

afterEach(() => {
  cleanup()
})

describe('views pane write settlement', () => {
  it('moves the reviewed status of a Task Folder member before reading its status', async () => {
    const repo = makeRepo('wt-member')
    const onPanelMutation = vi.fn(() => expect(mocks.readStatus).not.toHaveBeenCalled())
    const review = memberReview(repo.worktreePath, onPanelMutation)
    const { result } = renderHook(() => useScmViewWrite(repo), {
      wrapper: ({ children }) => (
        <TaskFolderMemberReviewContext.Provider value={review}>
          {children}
        </TaskFolderMemberReviewContext.Provider>
      )
    })

    await act(async () => {
      await result.current.run(async () => {}, 'done', 'failed')
    })

    expect(onPanelMutation).toHaveBeenCalledOnce()
    expect(mocks.readStatus).toHaveBeenCalledOnce()
  })

  it('refreshes ordinary checkout status and bumps its write revision after a write', async () => {
    const repo = makeRepo('wt-ordinary')
    const before = renderHook(() => useScmViewWriteRevision(repo.worktreeId))
    expect(before.result.current).toBe(0)

    await act(async () => {
      settleScmViewWrite(repo)
    })

    expect(before.result.current).toBe(1)
    expect(mocks.readStatus).toHaveBeenCalledWith(
      {
        worktreeId: repo.worktreeId,
        connectionId: null,
        worktreePath: repo.worktreePath,
        executionHostId: repo.executionHostId,
        gitCopy: null
      },
      { admissionTier: 'interactive' }
    )
  })

  it('invalidates nested folder refs and cached pages for a write instead of a direct status read', async () => {
    const nested = makeRepo('nested:folder-wt:app')
    const sibling = makeRepo('nested:folder-wt:other')
    const key = (repo: ScmRepo, view: string) => ({
      repoKey: repo.key,
      worktreeId: repo.worktreeId,
      view
    })
    writeFolderBranchCommits(
      key(nested, 'branches'),
      {
        main: { status: 'ready', result: EMPTY_HISTORY }
      },
      'head-1'
    )
    writeFolderBranchCommits(
      key(nested, 'worktrees'),
      {
        main: { status: 'ready', result: EMPTY_HISTORY }
      },
      'head-1'
    )
    writeFolderBranchCommits(
      key(sibling, 'branches'),
      {
        main: { status: 'ready', result: EMPTY_HISTORY }
      },
      'head-2'
    )

    const before = renderHook(() => useScmViewWriteRevision(nested.worktreeId))
    expect(before.result.current).toBe(0)

    await act(async () => {
      settleScmViewWrite(nested)
    })

    expect(before.result.current).toBe(1)
    expect(mocks.readStatus).not.toHaveBeenCalled()
    expect(readFolderBranchCache(key(nested, 'branches'))?.commits).toEqual({})
    expect(readFolderBranchCache(key(nested, 'worktrees'))?.commits).toEqual({})
    expect(readFolderBranchCache(key(sibling, 'branches'))?.commits.main?.status).toBe('ready')
    expect(invalidateFolderRepoRefs(nested.worktreeId)).toBe(true)
    expect(invalidateFolderRepoRefs('wt-ordinary')).toBe(false)
  })

  it('notifies write revision subscribers immediately when a write finishes', () => {
    const repo = makeRepo('wt-subscribed')
    const { result } = renderHook(() => useScmViewWriteRevision(repo.worktreeId))
    act(() => markScmViewWrite(repo.worktreeId))
    expect(result.current).toBe(1)
    act(() => markScmViewWrite(repo.worktreeId))
    expect(result.current).toBe(2)
  })
})
