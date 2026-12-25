// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as TaskFolderClient from '@/runtime/source-control/git/runtime-task-folder-client'
import type { TaskFolderMemberCheckout } from '../../../../../../shared/project/task-folder/task-folder-types'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'

const mocks = vi.hoisted(() => ({ commit: vi.fn(), status: vi.fn() }))
vi.mock('@/runtime/source-control/git/runtime-task-folder-client', async (importOriginal) => ({
  ...(await importOriginal<typeof TaskFolderClient>()),
  commitTaskFolderMember: mocks.commit,
  getTaskFolderStatus: mocks.status
}))

import { useSourceControlStatusRefresh } from '../sync/use-status-refresh'
import { TaskFolderMemberReview } from './task-folder-member-review'
import {
  useTaskFolderMemberReview,
  type TaskFolderMemberReviewValue
} from './task-folder-member-review-context'

const REMOTE = toRuntimeExecutionHostId('env-1')
const MEMBER: TaskFolderMemberCheckout = {
  memberId: 'api',
  displayName: 'api',
  kind: 'git',
  sourcePath: '/src/api',
  checkoutPath: '/task/api',
  relativePath: 'api'
}

/** The member's repository on its host; `holdReads` parks background reads with what they saw. */
const host: { token: string; branch: string; holdReads: boolean; held: (() => void)[] } = {
  token: '',
  branch: '',
  holdReads: false,
  held: []
}

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(host, { token: 'reviewed', branch: 'feature', holdReads: false, held: [] })
  mocks.status.mockImplementation((_route, _local, verifying: boolean) => {
    const seen = {
      repositories: [{ rootPath: '/task/api', statusToken: host.token, branch: host.branch }]
    }
    return host.holdReads && !verifying
      ? new Promise((resolve) => host.held.push(() => resolve(seen)))
      : Promise.resolve(seen)
  })
  mocks.commit.mockImplementation(async (_route, args: { expectedStatus?: string }) => {
    if (args.expectedStatus !== host.token) {
      throw new Error('Repository changed or could not be verified.')
    }
    host.token = 'committed'
    return { commitHash: 'abc', committedStagedOnly: true, statusToken: host.token }
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.resetAllMocks()
})

async function renderMember(hostId: ExecutionHostId, isAnchor: boolean) {
  const seen: { review: TaskFolderMemberReviewValue | null; mutated: () => Promise<void> } = {
    review: null,
    mutated: async () => {}
  }
  function Probe(): null {
    seen.review = useTaskFolderMemberReview()
    seen.mutated = useSourceControlStatusRefresh({
      activeRepoTarget: { kind: 'local' },
      activeWorktreeId: 'wt-api',
      worktreePath: '/task/api',
      isFolder: false,
      repositoryHuge: null,
      activeConnectionId: null
    }).refreshActiveGitStatusAfterMutation
    return null
  }
  const task = makeWorktree({ id: 'task', repoId: 'task', path: '/task' })
  render(
    <TaskFolderMemberReview
      task={task}
      hostId={hostId}
      member={MEMBER}
      isAnchor={isAnchor}
      platform="linux"
    >
      <Probe />
    </TaskFolderMemberReview>
  )
  await act(async () => {})
  expect(mocks.status).toHaveBeenCalledTimes(1)
  return {
    commit: () => act(async () => seen.review?.commit('update api')),
    stage: () =>
      act(async () => {
        host.token = 'staged'
        await seen.mutated()
      }),
    entriesChanged: () => act(async () => seen.review?.onStatusChange?.())
  }
}

const releaseReads = () => act(async () => host.held.splice(0).forEach((release) => release()))

it.each([
  { where: 'local anchor', hostId: 'local', isAnchor: true },
  { where: 'local companion', hostId: 'local', isAnchor: false },
  { where: 'remote anchor', hostId: REMOTE, isAnchor: true },
  { where: 'remote companion', hostId: REMOTE, isAnchor: false }
] as const)('commits right after the panel staged on a $where', async ({ hostId, isAnchor }) => {
  const member = await renderMember(hostId, isAnchor)
  host.holdReads = true
  await member.stage()

  await member.commit()

  expect(host.token).toBe('committed')
})

it('refuses a commit after staging once the branch moved', async () => {
  const member = await renderMember(REMOTE, false)
  host.holdReads = true
  await member.stage()
  host.branch = 'main'

  await expect(member.commit()).rejects.toThrow('Repository changed or could not be verified.')
  expect(mocks.commit).not.toHaveBeenCalled()
})

it('holds a commit to the reviewed status when the panel changed nothing', async () => {
  const member = await renderMember(REMOTE, false)
  host.token = 'changed elsewhere'

  await expect(member.commit()).rejects.toThrow('Repository changed or could not be verified.')
  expect(host.token).toBe('changed elsewhere')
})

it('ignores a read that started before the panel staged', async () => {
  const member = await renderMember(REMOTE, false)
  host.holdReads = true
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
  expect(host.held).toHaveLength(1)
  await member.stage()
  await releaseReads()

  await member.commit()

  expect(host.token).toBe('committed')
})

it('reviews against the status read after staging, not whatever comes later', async () => {
  const member = await renderMember(REMOTE, false)
  await member.stage()
  host.token = 'changed elsewhere'

  await expect(member.commit()).rejects.toThrow('Repository changed or could not be verified.')
  expect(mocks.commit.mock.calls[0]?.[1]).toMatchObject({ expectedStatus: 'staged' })
})

it.each([true, false])(
  'rereads a remote member once its entries change (anchor: %s)',
  async (isAnchor) => {
    const member = await renderMember(REMOTE, isAnchor)
    host.token = 'staged elsewhere'
    await member.entriesChanged()
    await member.entriesChanged()
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(mocks.status).toHaveBeenCalledTimes(2)

    await member.commit()

    expect(host.token).toBe('committed')
  }
)

it.each([true, false])(
  'leaves a local member to its watcher when entries change (anchor: %s)',
  async (isAnchor) => {
    const member = await renderMember('local', isAnchor)
    await member.entriesChanged()
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(mocks.status).toHaveBeenCalledTimes(1)
  }
)
