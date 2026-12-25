// @vitest-environment happy-dom
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type { ScmRepo } from '../repos/scm-repo-types'

const { callRuntimeRpc } = vi.hoisted(() => ({
  callRuntimeRpc: vi.fn<(...args: unknown[]) => Promise<unknown>>()
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc }))
vi.mock('../../folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))

import { useFolderRepoBranches } from '../../folder/use-folder-repo-branches'
import { useScmUnpushedCommits } from './commits/use-scm-unpushed-commits'
import { ContributorsView } from './contributors/contributors-view'
import { ScmInlineActionReads } from './scm-inline-action-context'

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
const PAIRED: RuntimeGitContext = {
  target: { kind: 'environment', environmentId: 'env-1' },
  worktreeId: 'wt-1',
  worktreePath: '/repo'
}
const PASSIVE = { worktree: 'id:wt-1' }
const USER_ACT = { worktree: 'id:wt-1', wakeWslDistro: true }

const sent = (method: string): unknown[] =>
  callRuntimeRpc.mock.calls.filter((call) => call[1] === method).map((call) => call[2])

/** A host whose WSL distro is stopped until a read marked as a user act has started it. */
beforeEach(() => {
  let running = false
  callRuntimeRpc.mockReset()
  callRuntimeRpc.mockImplementation(async (_target, method, params) => {
    const wake = typeof params === 'object' && params !== null && 'wakeWslDistro' in params
    if (!running && !wake) {
      throw new Error("WSL distro 'Ubuntu' is not running.")
    }
    await Promise.resolve()
    running = true
    return method === 'git.localBranches' ? { current: 'main', branches: ['main'] } : []
  })
})

afterEach(cleanup)

it('lists branches passively, and starts the distro before the other reads on Refresh', async () => {
  const { result } = renderHook(() => useFolderRepoBranches({ context: PAIRED, cacheKey: null }))
  await waitFor(() => expect(result.current.state.status).toBe('error'))
  expect(sent('git.localBranches')).toEqual([PASSIVE])

  act(() => result.current.refresh())
  await waitFor(() => expect(result.current.state.status).toBe('ready'))
  expect(sent('git.localBranches')).toEqual([PASSIVE, USER_ACT])
})

it('reads the current branch for inline actions as a user act only on Refresh', async () => {
  const view = (refreshRevision: number): React.JSX.Element => (
    <ScmInlineActionReads repo={REPO} refreshRevision={refreshRevision} readCurrentBranch>
      {null}
    </ScmInlineActionReads>
  )
  const { rerender } = render(view(0))
  await waitFor(() => expect(sent('git.localBranches')).toEqual([PASSIVE]))

  rerender(view(1))
  await waitFor(() => expect(sent('git.localBranches')).toEqual([PASSIVE, USER_ACT]))
})

it('never starts the distro to mark unpushed commits', async () => {
  const branch = { id: 'refs/heads/topic', name: 'topic', category: 'branches' as const }
  const history = {
    items: [{ id: 'tip', parentIds: [], subject: 'tip', message: 'tip' }],
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50
  }
  renderHook(() => useScmUnpushedCommits({ repo: REPO, result: history, branch }))
  await waitFor(() => expect(sent('git.localBranches')).toEqual([PASSIVE]))
})

it('lists contributors as a user act only on Refresh', async () => {
  const { rerender } = render(<ContributorsView repo={REPO} refreshRevision={0} depth={0} />)
  await waitFor(() =>
    expect(sent('git.contributors')).toEqual([expect.not.objectContaining({ wakeWslDistro: true })])
  )

  rerender(<ContributorsView repo={REPO} refreshRevision={1} depth={0} />)
  await waitFor(() =>
    expect(sent('git.contributors')).toEqual([
      expect.anything(),
      expect.objectContaining({ wakeWslDistro: true })
    ])
  )
})
