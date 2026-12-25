// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type * as TaskFolderClient from '@/runtime/source-control/git/runtime-task-folder-client'
import type { TaskFolderMemberCheckout } from '../../../../../../shared/project/task-folder/task-folder-types'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'

const mocks = vi.hoisted(() => ({ commit: vi.fn(), push: vi.fn(), status: vi.fn() }))
vi.mock('@/runtime/source-control/git/runtime-task-folder-client', async (importOriginal) => ({
  ...(await importOriginal<typeof TaskFolderClient>()),
  commitTaskFolderMember: mocks.commit,
  pushTaskFolderMember: mocks.push,
  getTaskFolderStatus: mocks.status
}))
vi.mock('./use-task-folder-status', () => {
  const status = {
    onStatusChange: () => {},
    snapshot: {
      repositories: [{ rootPath: '/task/api', statusToken: 'reviewed', branch: 'feature' }]
    },
    stale: false,
    failure: null,
    loadStatus: () => {},
    refreshStatus: () => {},
    refreshing: false,
    invalidateStatus: () => {},
    isCurrentSnapshot: () => true
  }
  return { useTaskFolderStatus: () => status }
})

vi.mock('../sync/remote-refresh', () => ({
  refreshSourceControlAfterRemoteAction: vi.fn(),
  resolveRemoteActionError: (_kind: string, error: unknown) => String(error)
}))

import { useSourceControlCommitAction } from '../commit/use-commit-action'
import { runCreatePrIntentBranchPrep } from '../review/create-pr-intent-branch-prep'
import { useSourceControlRemoteActionRunner } from '../sync/use-remote-action-runner'
import { TaskFolderMemberReview } from './task-folder-member-review'
import { getWorktreeOperationStore } from './worktree-operation-store'
import {
  useTaskFolderMemberReview,
  type TaskFolderMemberReviewValue
} from './task-folder-member-review-context'

const MEMBER: TaskFolderMemberCheckout = {
  memberId: 'api',
  displayName: 'api',
  kind: 'git',
  sourcePath: '/src/api',
  checkoutPath: '/task/api',
  relativePath: 'api'
}

function renderInReview<T>(hostId: ExecutionHostId, useProbe: () => T): T {
  const seen: { value: T | null } = { value: null }
  function Probe(): null {
    seen.value = useProbe()
    return null
  }
  render(
    <TaskFolderMemberReview
      task={makeWorktree({ id: 'task', repoId: 'task', path: '/task' })}
      hostId={hostId}
      member={MEMBER}
      isAnchor={false}
      platform="linux"
    >
      <Probe />
    </TaskFolderMemberReview>
  )
  if (!seen.value) {
    throw new Error('No member review was provided')
  }
  return seen.value
}

function renderReview(hostId: ExecutionHostId): TaskFolderMemberReviewValue {
  return renderInReview(hostId, () => {
    const review = useTaskFolderMemberReview()
    if (!review) {
      throw new Error('No member review was provided')
    }
    return review
  })
}

afterEach(() => {
  cleanup()
  mocks.commit.mockReset()
  mocks.push.mockReset()
  mocks.status.mockReset()
})

it('amends with the reviewed status token and never asks the host to stage', async () => {
  mocks.commit.mockResolvedValue({ commitHash: 'abc', committedStagedOnly: false })
  const review = renderReview('local')

  await act(() => review.commit('reworded', { amend: true }))

  expect(mocks.commit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ worktreeId: 'task', target: { kind: 'local' } }),
    {
      memberRootPath: '/task/api',
      message: 'reworded',
      expectedStatus: 'reviewed',
      stageAllIfIndexEmpty: false,
      amend: true
    }
  )
})

it('refuses an amend on a host that cannot verify member writes', async () => {
  const review = renderReview('ssh:box')

  await expect(review.commit('reworded', { amend: true })).rejects.toThrow(
    'This host cannot verify task member writes.'
  )
  expect(mocks.commit).not.toHaveBeenCalled()
})

/** A host that, like reviewedStatus, refuses a write whose token is not the repository's own now. */
function reviewingHost() {
  const writes: string[] = []
  const host = { token: 'reviewed', branch: 'feature', writes }
  const write = (name: string, expected: string | undefined): void => {
    if (expected !== host.token) {
      throw new Error('Repository changed or could not be verified.')
    }
    host.writes.push(name)
    host.token = `after-${name}`
  }
  mocks.status.mockImplementation(async () => ({
    repositories: [{ rootPath: '/task/api', statusToken: host.token, branch: host.branch }]
  }))
  mocks.commit.mockImplementation(async (_route, args: { expectedStatus?: string }) => {
    write('commit', args.expectedStatus)
    return { commitHash: 'abc', committedStagedOnly: true, statusToken: host.token }
  })
  mocks.push.mockImplementation(async (_route, _root, expected: string | undefined) =>
    write('push', expected)
  )
  return host
}

function renderCommitActions(worktreeId: string) {
  const operationStore = getWorktreeOperationStore(worktreeId, 'local', 'instance-1')
  operationStore.setState({ draft: 'update api' })
  const noop = async (): Promise<void> => {}
  const actions = renderInReview('local', () => {
    const shared = {
      activeRepoTarget: { kind: 'local' as const },
      activeWorktree: null,
      activeWorktreeId: worktreeId,
      operationStore,
      refreshActiveGitStatusAfterMutation: noop,
      refreshBranchCompareRef: { current: noop },
      refreshGitHistoryRef: { current: noop },
      worktreePath: '/task/api'
    }
    const { handleCommit } = useSourceControlCommitAction({
      ...shared,
      beginGitBranchCompareRequest: () => {},
      compareBaseRef: null,
      stagedCount: 1,
      unresolvedConflictCount: 0,
      updateCommitDraft: () => {}
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double; only push and sync are run, and the rest of the store actions are omitted.
    const { runCompoundCommitAction } = useSourceControlRemoteActionRunner({
      ...shared,
      branchName: 'feature',
      effectiveBaseRef: null,
      grouped: { staged: [], unstaged: [], untracked: [] },
      handleCommit,
      remoteStatus: undefined,
      remoteStatusForActions: undefined,
      syncBranch: async (
        _id: string,
        _path: string,
        _connection: unknown,
        _target: unknown,
        options?: { reviewedPush?: () => Promise<void> }
      ) => options?.reviewedPush?.()
    } as unknown as Parameters<typeof useSourceControlRemoteActionRunner>[0])
    return { handleCommit, runCompoundCommitAction }
  })
  return { ...actions, operationStore }
}

const AFTER_STAGING = { skipStagedSnapshotCheck: true }

it.each([
  { kind: 'commit', writes: ['commit'] },
  { kind: 'push', writes: ['commit', 'push'] },
  { kind: 'sync', writes: ['commit', 'push'] }
] as const)('lands a smart $kind once staging moved the reviewed status', async (row) => {
  const host = reviewingHost()
  const actions = renderCommitActions(`wt-smart-${row.kind}`)
  host.token = 'staged'

  await act(async () => {
    await (row.kind === 'commit'
      ? actions.handleCommit('update api', AFTER_STAGING)
      : actions.runCompoundCommitAction(row.kind, AFTER_STAGING))
  })

  expect(actions.operationStore.getState()).toMatchObject({
    commitError: null,
    remoteActionError: null
  })
  expect(host.writes).toEqual(row.writes)
})

it('lands the commit Create PR makes after staging', async () => {
  const host = reviewingHost()
  const { handleCommit, operationStore } = renderCommitActions('wt-create-pr')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double; only fields this step reads are stubbed.
  const input = {
    handleCommit,
    operationStore,
    operationTarget: {
      target: { kind: 'local' },
      worktreeId: 'wt-create-pr',
      worktreePath: '/task/api'
    },
    setCreatePrIntentNotice: () => {},
    snapshot: {
      abortIfStale: () => false,
      refreshIntentSnapshot: async () => true,
      stageLatestIntentPaths: async () => {
        host.token = 'staged'
        return true
      },
      entries: [{ path: 'api.ts', status: 'modified', area: 'staged' }],
      upstreamStatus: undefined
    }
  } as unknown as Parameters<typeof runCreatePrIntentBranchPrep>[0]

  await act(async () => {
    await expect(runCreatePrIntentBranchPrep(input)).resolves.toBe(true)
  })
  expect(host.writes).toEqual(['commit'])
})

it('still refuses an ordinary commit of a repository that changed since review', async () => {
  const host = reviewingHost()
  const { handleCommit } = renderCommitActions('wt-ordinary')
  host.token = 'changed'

  await act(async () => {
    await expect(handleCommit('update api')).resolves.toBe(false)
  })
  expect(host.writes).toEqual([])
})

it('refuses to commit staged changes to a branch other than the reviewed one', async () => {
  const host = reviewingHost()
  const { handleCommit } = renderCommitActions('wt-branch-moved')
  host.token = 'staged'
  host.branch = 'main'

  await act(async () => {
    await expect(handleCommit('update api', AFTER_STAGING)).resolves.toBe(false)
  })
  expect(host.writes).toEqual([])
})
