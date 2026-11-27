// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { resolveWorktreeGitCopy } from '@/lib/workspace/ownership/worktree-git-copy'
import { getRuntimeGitRefs } from '@/runtime/source-control/git/runtime-git-status-client'
import { listRuntimeGitStashes } from '@/runtime/source-control/git/runtime-git-stash-client'
import type { SshConnectionState } from '../../../../../../../shared/remote-runtime/ssh/ssh-types'
import { refreshGitStatusForWorktree } from '../../sync/git-status-refresh'
import { useScmViewRepoRead } from '../views/use-scm-view-repo-read'
import type { ScmRepo } from './scm-repo-types'
import { useScmStashRevision } from './scm-stash-revision'
import { useScmStatusRefresh } from './use-scm-status-refresh'

vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return {
    useAppStore: create(() => ({
      rightSidebarOpen: true,
      rightSidebarEffectiveTab: 'source-control',
      sshConnectionStates: new Map(),
      sshStateByEnvironment: new Map(),
      runtimeStatusByEnvironmentId: new Map(),
      gitStatusByWorktree: {},
      gitStatusHeadByWorktree: {},
      gitStatusBranchByWorktree: {},
      gitStatusHugeByWorktree: {},
      remoteStatusesByWorktree: {}
    }))
  }
})
vi.mock('@/lib/workspace/ownership/worktree-git-copy', () => ({
  resolveWorktreeGitCopy: vi.fn()
}))
vi.mock('@/lib/window-activity/window-visibility-interval', () => ({
  isWindowVisible: () => true,
  windowPollSlowdown: () => 1
}))
vi.mock('@/runtime/hosts/connections/runtime-host-contact-regained', () => ({
  subscribeRuntimeHostContactRegained: () => () => {}
}))
vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitRefs: vi.fn()
}))
vi.mock('@/runtime/source-control/git/runtime-git-stash-client', () => ({
  listRuntimeGitStashes: vi.fn()
}))
vi.mock('../../sync/git-status-refresh', () => ({ refreshGitStatusForWorktree: vi.fn() }))
vi.mock('./scm-owner-status-observers', () => ({ scmOwnerRefresher: () => null }))

function repo(name: string, overrides: Partial<ScmRepo> = {}): ScmRepo {
  return {
    key: `local::${name}`,
    worktreeId: `repo::/work/${name}`,
    worktreePath: `/work/${name}`,
    origin: 'workspace',
    kind: 'repository',
    scope: null,
    executionHostId: 'local',
    target: { kind: 'local' },
    connectionId: null,
    name,
    pathLabel: name,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: true,
    nested: null,
    initialBranch: 'main',
    ...overrides
  }
}

function useRefresh(repos: ScmRepo[]): void {
  useScmStatusRefresh({
    scopeKey: repos[0].key,
    repos,
    selectedKeys: [],
    folder: null,
    settings: null
  })
}

const elapse = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(getRuntimeGitRefs).mockResolvedValue([])
  vi.mocked(listRuntimeGitStashes).mockResolvedValue([])
  vi.mocked(refreshGitStatusForWorktree).mockResolvedValue()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.resetAllMocks()
  useAppStore.setState({
    rightSidebarOpen: true,
    sshConnectionStates: new Map(),
    sshStateByEnvironment: new Map()
  })
})

it('reloads a single worktree’s view when only a non-upstream remote ref moves', async () => {
  const target = repo('single-refs')
  const repos = [target]
  vi.mocked(resolveWorktreeGitCopy).mockReturnValue({
    hostId: 'local',
    worktreeId: target.worktreeId,
    connectionId: undefined,
    transport: { kind: 'local' }
  })
  const remoteRef = { id: 'refs/remotes/origin/topic', name: 'origin/topic' }
  vi.mocked(getRuntimeGitRefs).mockResolvedValue([{ ...remoteRef, revision: 'a'.repeat(40) }])
  const { result } = renderHook(() => {
    useRefresh(repos)
    return useScmViewRepoRead(target, 0, getRuntimeGitRefs, 'Could not read refs')
  })
  await elapse(0)
  expect(result.current.data?.[0]?.revision).toBe('a'.repeat(40))

  vi.mocked(getRuntimeGitRefs).mockResolvedValue([{ ...remoteRef, revision: 'b'.repeat(40) }])
  await elapse(180_000)
  expect(result.current.data?.[0]?.revision).toBe('b'.repeat(40))
})

it('retries stash sampling after a failure and refreshes only Stashes when an older stash is dropped', async () => {
  const target = repo('stash-reflog', {
    origin: 'nested',
    worktreeId: 'nested:repo::/work:stash-reflog',
    nested: { relativePath: 'stash-reflog', displayName: 'stash-reflog', depth: 1, branch: 'main' }
  })
  const repos = [target]
  vi.mocked(resolveWorktreeGitCopy).mockReturnValue({
    hostId: 'local',
    worktreeId: target.worktreeId,
    connectionId: undefined,
    transport: { kind: 'local' }
  })
  const newest = {
    index: 0,
    selector: 'stash@{0}',
    commit: 'c'.repeat(40),
    message: 'newest',
    branch: 'main',
    date: null
  }
  vi.mocked(listRuntimeGitStashes).mockResolvedValue([
    newest,
    { ...newest, index: 1, selector: 'stash@{1}', commit: 'd'.repeat(40), message: 'older' }
  ])
  const settings = { autorefresh: true, autofetch: false, autofetchPeriod: 180 }
  const readBranches = vi.fn().mockResolvedValue(['topic'])
  const { result } = renderHook(() => {
    useScmStatusRefresh({ scopeKey: target.key, repos, selectedKeys: [], folder: null, settings })
    const stashRevision = useScmStashRevision(target.key)
    const stashes = useScmViewRepoRead(
      target,
      0,
      listRuntimeGitStashes,
      'Could not read stashes',
      String(stashRevision)
    )
    const branches = useScmViewRepoRead<string[]>(
      target,
      0,
      readBranches,
      'Could not read branches'
    )
    return { stashes, branches }
  })
  await elapse(0)
  expect(result.current.stashes.data?.map((stash) => stash.message)).toEqual(['newest', 'older'])
  expect(result.current.branches.data).toEqual(['topic'])

  readBranches.mockResolvedValue(['unexpected reload'])
  vi.mocked(listRuntimeGitStashes).mockRejectedValue(new Error('SSH timed out'))
  await elapse(180_000)
  expect(result.current.stashes.error).toBeNull()
  expect(result.current.branches.data).toEqual(['topic'])

  vi.mocked(listRuntimeGitStashes).mockResolvedValue([newest])
  await elapse(180_000)
  expect(result.current.stashes.data?.map((stash) => stash.message)).toEqual(['newest'])
  expect(result.current.branches.data).toEqual(['topic'])
})

it.each(['closing the panel', 'switching workspaces'])(
  'does not read stashes for a pending refs sample after %s',
  async (change) => {
    const target = repo('stale-sample')
    const other = repo('other-sample')
    vi.mocked(resolveWorktreeGitCopy).mockImplementation((_state, worktreeId) => ({
      hostId: 'local',
      worktreeId,
      connectionId: undefined,
      transport: { kind: 'local' }
    }))
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof getRuntimeGitRefs>>>()
    vi.mocked(getRuntimeGitRefs).mockImplementation(({ worktreeId }) =>
      worktreeId === target.worktreeId ? pending.promise : Promise.resolve([])
    )
    const { rerender } = renderHook(({ repos }) => useRefresh(repos), {
      initialProps: { repos: [target] }
    })
    await elapse(0)
    expect(getRuntimeGitRefs).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: target.worktreeId })
    )
    if (change === 'closing the panel') {
      act(() => useAppStore.setState({ rightSidebarOpen: false }))
    } else {
      rerender({ repos: [other] })
    }
    pending.resolve([])
    await elapse(0)
    expect(listRuntimeGitStashes).not.toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: target.worktreeId })
    )
  }
)

it('rereads an unselected SSH owner on reconnection, without waking an owner with the same ID on another host', async () => {
  const targetId = 'test-ssh'
  const local = repo('local-ssh', {
    origin: 'owner',
    executionHostId: `ssh:${targetId}`,
    connectionId: targetId
  })
  const remote = repo('paired-ssh', {
    origin: 'owner',
    target: { kind: 'environment', environmentId: 'hub' },
    connectionId: targetId
  })
  const repos = [local, remote]
  vi.mocked(resolveWorktreeGitCopy).mockImplementation((_state, worktreeId, hostId) => ({
    hostId: hostId ?? null,
    worktreeId,
    connectionId: targetId,
    transport:
      worktreeId === local.worktreeId
        ? { kind: 'local' }
        : { kind: 'environment', environmentId: 'hub' }
  }))
  const down: SshConnectionState = {
    targetId,
    status: 'reconnecting',
    error: null,
    reconnectAttempt: 1
  }
  const up: SshConnectionState = { ...down, status: 'connected' }
  const bucket = {
    connectionStates: new Map([[targetId, down]]),
    targetLabels: new Map(),
    targetGenerations: new Map(),
    removedTargetLabels: new Map(),
    targetsHydrated: true
  }
  useAppStore.setState({
    sshConnectionStates: new Map([[targetId, down]]),
    sshStateByEnvironment: new Map([['hub', bucket]])
  })
  renderHook(() => useRefresh(repos))
  await elapse(0)

  await act(async () => useAppStore.setState({ sshConnectionStates: new Map([[targetId, up]]) }))
  const readStatus = vi.mocked(refreshGitStatusForWorktree)
  expect(readStatus).toHaveBeenCalledWith(
    expect.objectContaining({ worktreeId: local.worktreeId, connectionId: targetId })
  )
  expect(readStatus).not.toHaveBeenCalledWith(
    expect.objectContaining({ worktreeId: remote.worktreeId })
  )

  await act(async () =>
    useAppStore.setState({
      sshStateByEnvironment: new Map([
        ['hub', { ...bucket, connectionStates: new Map([[targetId, up]]) }]
      ])
    })
  )
  expect(readStatus).toHaveBeenCalledWith(
    expect.objectContaining({ worktreeId: remote.worktreeId, connectionId: targetId })
  )

  await elapse(3000)
  readStatus.mockClear()
  act(() =>
    useAppStore.setState({
      sshStateByEnvironment: new Map([
        ['hub', { ...bucket, targetsHydrated: false, connectionStates: new Map() }]
      ])
    })
  )
  act(() =>
    useAppStore.setState({
      sshStateByEnvironment: new Map([
        ['hub', { ...bucket, connectionStates: new Map([[targetId, up]]) }]
      ])
    })
  )
  await elapse(3000)
  expect(readStatus).not.toHaveBeenCalled()
})
