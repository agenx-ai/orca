// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import type { SourceControlScope } from '@/components/right-sidebar/source-control/panel/worktree-scope'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import {
  listRuntimeGitRemotesMock,
  statusBarTestStore
} from './use-scm-repo-status-bar.test-fixture'

vi.mock('@/store/index', async () => ({
  useAppStore: (await import('./use-scm-repo-status-bar.test-fixture')).statusBarTestStore
}))
vi.mock('@/runtime/source-control/git/runtime-git-remote-client', async () => ({
  listRuntimeGitRemotes: (await import('./use-scm-repo-status-bar.test-fixture'))
    .listRuntimeGitRemotesMock
}))
vi.mock('@/components/right-sidebar/source-control/folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))
vi.mock('@/components/right-sidebar/source-control/scm/repos/use-scm-repo-reachable', () => ({
  useScmRepoReachable: () => true
}))
vi.mock(
  '@/components/right-sidebar/source-control/branches/workspace-branch-switch-status',
  () => ({
    copyOwnsStatusSlot: () => true
  })
)

import { useScmRepoStatusBar } from './use-scm-repo-status-bar'

const WORKTREE_ID = 'repo:/a'

const SCOPE: SourceControlScope = {
  worktreeId: WORKTREE_ID,
  repoId: 'repo',
  executionHostId: 'local',
  attachedAt: 0,
  placementWorkspaceId: WORKTREE_ID,
  repo: { id: 'repo', path: '/a', displayName: 'a', badgeColor: '', addedAt: 0 },
  worktree: makeWorktree({ id: WORKTREE_ID, repoId: 'repo', path: '/a', head: 'head1' }),
  gitCopy: {
    worktreeId: WORKTREE_ID,
    hostId: 'local',
    connectionId: undefined,
    transport: { kind: 'local' }
  }
}

const REPO: ScmRepo = {
  key: 'local::a',
  origin: 'workspace',
  kind: 'repository',
  scope: SCOPE,
  worktreeId: WORKTREE_ID,
  worktreePath: '/a',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'a',
  pathLabel: 'a',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: true,
  nested: null,
  initialBranch: 'main'
}

beforeEach(() => {
  listRuntimeGitRemotesMock.mockReset()
})

afterEach(cleanup)

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function landStatusRead(): Promise<void> {
  // The next status read lands; `git remote add` wrote no ref or entry.
  await act(async () => {
    statusBarTestStore.setState({ gitStatusByWorktree: { [WORKTREE_ID]: [] } })
  })
}

describe('useScmRepoStatusBar remote presence', () => {
  it('re-reads remotes after a status refresh, so adding one re-enables Publish', async () => {
    const recheck = Promise.withResolvers<{ name: string }[]>()
    listRuntimeGitRemotesMock.mockResolvedValueOnce([]).mockReturnValueOnce(recheck.promise)
    const { result } = renderHook(() => useScmRepoStatusBar(REPO))

    await flush()
    expect(listRuntimeGitRemotesMock).toHaveBeenCalledTimes(1)
    expect(result.current.view?.sync).toMatchObject({
      action: 'publish',
      blockedReason: 'no-remote'
    })

    await landStatusRead()
    await flush()
    expect(listRuntimeGitRemotesMock).toHaveBeenCalledTimes(2)

    await act(async () => recheck.resolve([{ name: 'origin' }]))
    await flush()
    expect(result.current.view?.sync).toMatchObject({ action: 'publish', blockedReason: null })
  })

  it('keeps the absent result while a status-refresh re-read is in flight', async () => {
    const recheck = Promise.withResolvers<{ name: string }[]>()
    listRuntimeGitRemotesMock.mockResolvedValueOnce([]).mockReturnValueOnce(recheck.promise)
    const { result } = renderHook(() => useScmRepoStatusBar(REPO))

    await flush()
    expect(result.current.view?.sync?.blockedReason).toBe('no-remote')

    await landStatusRead()
    await flush()
    expect(listRuntimeGitRemotesMock).toHaveBeenCalledTimes(2)
    expect(result.current.view?.sync?.blockedReason).toBe('no-remote')

    await act(async () => recheck.resolve([]))
    await flush()
    expect(result.current.view?.sync?.blockedReason).toBe('no-remote')
  })

  it('does not re-read remotes after a status refresh once a remote is present', async () => {
    listRuntimeGitRemotesMock.mockResolvedValue([{ name: 'origin' }])
    const { result } = renderHook(() => useScmRepoStatusBar(REPO))

    await flush()
    expect(listRuntimeGitRemotesMock).toHaveBeenCalledTimes(1)
    expect(result.current.view?.sync?.blockedReason).toBeNull()

    await landStatusRead()
    await flush()
    await landStatusRead()
    await flush()
    expect(listRuntimeGitRemotesMock).toHaveBeenCalledTimes(1)
    expect(result.current.view?.sync?.blockedReason).toBeNull()
  })
})
