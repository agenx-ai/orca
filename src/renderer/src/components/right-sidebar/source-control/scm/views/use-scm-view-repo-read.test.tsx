// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ScmRepo } from '../repos/scm-repo-types'

const { callRuntimeRpc } = vi.hoisted(() => ({
  callRuntimeRpc: vi.fn<(...args: unknown[]) => Promise<unknown>>()
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc }))
vi.mock('./use-scm-view-write', () => ({
  useScmViewWrite: () => ({ busy: false, blocked: null, run: vi.fn() }),
  useScmViewWriteRevision: () => 0
}))
vi.mock('./scm-view-confirm-dialog', () => ({
  useScmViewConfirm: () => ({ confirm: vi.fn(async () => false), dialog: () => null })
}))

import { listRuntimeGitRemotes } from '@/runtime/source-control/git/runtime-git-remote-client'
import { listRuntimeGitWorktrees } from '@/runtime/source-control/git/runtime-git-repository-view-client'
import { listRuntimeGitStashes } from '@/runtime/source-control/git/runtime-git-stash-client'
import { listRuntimeGitTags } from '@/runtime/source-control/git/runtime-git-tag-client'
import { pickScmPushRemote } from './scm-view-write-outcomes'
import { useStashActions } from './stashes/use-stash-actions'
import { useScmViewRepoRead } from './use-scm-view-repo-read'

const REPO: ScmRepo = {
  key: 'local::wt-1',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-1',
  worktreePath: '/repo',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'repo',
  pathLabel: '/repo',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}
const PASSIVE = { worktree: 'id:wt-1' }
const USER_ACT = { worktree: 'id:wt-1', wakeWslDistro: true }

const sent = (method: string): unknown[] =>
  callRuntimeRpc.mock.calls.filter((call) => call[1] === method).map((call) => call[2])

beforeEach(() => {
  callRuntimeRpc.mockReset()
  callRuntimeRpc.mockResolvedValue([])
})

afterEach(cleanup)

it.each([
  { method: 'git.stashList', read: listRuntimeGitStashes },
  { method: 'git.tagList', read: listRuntimeGitTags },
  { method: 'git.remoteList', read: listRuntimeGitRemotes },
  { method: 'git.worktreeList', read: listRuntimeGitWorktrees }
])('marks only a manual refresh of $method as a user act', async ({ method, read }) => {
  const { rerender } = renderHook(
    ({ refresh, key }) =>
      useScmViewRepoRead<unknown>(REPO, refresh, read, 'Could not read the list', key),
    { initialProps: { refresh: 3, key: 'a' } }
  )
  await waitFor(() => expect(sent(method)).toEqual([PASSIVE]))

  await act(async () => rerender({ refresh: 4, key: 'a' }))
  await waitFor(() => expect(sent(method)).toEqual([PASSIVE, USER_ACT]))

  // A background change rereads without waking the distro, also after a refresh.
  await act(async () => rerender({ refresh: 4, key: 'b' }))
  await waitFor(() => expect(sent(method)).toEqual([PASSIVE, USER_ACT, PASSIVE]))
})

it('reads the remotes for a tag push as a user act', async () => {
  callRuntimeRpc.mockResolvedValue([{ name: 'origin', fetchUrl: null, pushUrl: null }])
  await expect(pickScmPushRemote(REPO, async () => null)).resolves.toBe('origin')
  expect(sent('git.remoteList')).toEqual([USER_ACT])
})

it('reads the stashes for Drop All as a user act', async () => {
  const { result } = renderHook(() => useStashActions(REPO))
  await act(async () => result.current.dropAll())
  expect(sent('git.stashList')).toEqual([USER_ACT])
})
