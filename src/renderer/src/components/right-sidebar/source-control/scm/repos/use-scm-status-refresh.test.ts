// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { resolveWorktreeGitCopy } from '@/lib/workspace/ownership/worktree-git-copy'
import {
  fetchRuntimeGitRemote,
  listRuntimeGitRemotes
} from '@/runtime/source-control/git/runtime-git-remote-client'
import { fetchRuntimeGit } from '@/runtime/source-control/git/runtime-git-sync-client'
import { getRuntimeGitRefs } from '@/runtime/source-control/git/runtime-git-status-client'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { listRuntimeGitStashes } from '@/runtime/source-control/git/runtime-git-stash-client'
import type { SshConnectionState } from '../../../../../../../shared/remote-runtime/ssh/ssh-types'
import { readFolderRepoRefsRevision } from '../../folder/folder-repo-refs-invalidation'
import { folderNestedRepoScope } from '../../folder/folder-nested-repo-scope'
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
vi.mock('@/attention/orca-window-foreground-focus', () => ({
  isOrcaWindowForegroundFocused: () => true
}))
vi.mock('@/runtime/source-control/git/runtime-git-remote-client', () => ({
  fetchRuntimeGitRemote: vi.fn(),
  listRuntimeGitRemotes: vi.fn()
}))
vi.mock('@/runtime/source-control/git/runtime-git-sync-client', () => ({
  fetchRuntimeGit: vi.fn()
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
    return useScmViewRepoRead(
      target,
      0,
      (context) => getRuntimeGitRefs(context),
      'Could not read refs'
    )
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

it('serializes due autofetch periods and respects scoped opt-out and remote mode', async () => {
  const folderRepo = {
    id: 'folder-repo',
    path: '/work',
    displayName: 'work',
    badgeColor: 'gray',
    addedAt: 0,
    kind: 'folder' as const
  }
  const folderWorktree = makeWorktree({ id: 'folder:fetch', repoId: folderRepo.id, path: '/work' })
  const scoped = (name: string, autofetch?: false | 'all'): ScmRepo => {
    const nested = {
      relativePath: name,
      displayName: name,
      depth: 1,
      branch: 'main',
      ...(autofetch === undefined
        ? {}
        : { refreshSettings: { autorefresh: false, autofetch, autofetchPeriod: 90 } })
    }
    const scope = folderNestedRepoScope({
      folderRepo,
      folderWorktree,
      folderPath: '/work',
      repo: nested,
      target: { kind: 'local' },
      executionHostId: 'local'
    })
    if (!scope) {
      throw new Error('Missing folder repo scope')
    }
    return repo(name, { origin: 'nested', scope, nested, worktreeId: scope.worktreeId })
  }
  const legacy = scoped('old-host')
  const all = scoped('all-remotes', 'all')
  const disabled = scoped('disabled', false)
  const repos = [legacy, all, disabled]
  const refs = new Map<string | null | undefined, string[]>()
  const moveRef = (id: string | null | undefined, remote: string): void => {
    refs.set(id, [...(refs.get(id) ?? []), remote])
  }
  vi.mocked(getRuntimeGitRefs).mockImplementation(async ({ worktreeId }) =>
    (refs.get(worktreeId) ?? []).map((name, i) => ({ id: `refs/remotes/${name}/${i}`, name }))
  )
  const secondDefault = Promise.withResolvers<void>()
  vi.mocked(fetchRuntimeGit).mockImplementation(async ({ worktreeId }) => {
    if (refs.has(worktreeId)) {
      await secondDefault.promise
    }
    moveRef(worktreeId, 'default')
  })
  vi.mocked(listRuntimeGitRemotes).mockResolvedValue(
    ['origin', 'upstream'].map((name) => ({ name, fetchUrl: null, pushUrl: null }))
  )
  vi.mocked(fetchRuntimeGitRemote).mockImplementation(async ({ worktreeId }, remote) => {
    moveRef(worktreeId, remote)
  })
  const settings = { autorefresh: false, autofetch: true, autofetchPeriod: 60 }
  const { rerender } = renderHook(
    ({ activeRepos }) =>
      useScmStatusRefresh({
        scopeKey: 'folder:fetch',
        repos: activeRepos,
        selectedKeys: [],
        folder: null,
        settings
      }),
    { initialProps: { activeRepos: repos } }
  )

  await elapse(60_000)
  expect([...refs.values()]).toEqual([['default']])
  const late = scoped('late-all', 'all')
  rerender({ activeRepos: [...repos, late] })
  await elapse(30_000)
  expect(refs.get(all.worktreeId)).toEqual(['origin', 'upstream'])
  expect(refs.has(late.worktreeId)).toBe(false)
  await elapse(120_000)
  expect(readFolderRepoRefsRevision(legacy.worktreeId)).toBe(1)
  expect(readFolderRepoRefsRevision(all.worktreeId)).toBe(1)

  secondDefault.resolve()
  await elapse(0)
  expect(refs.get(legacy.worktreeId)).toEqual(['default', 'default'])
  expect(refs.get(all.worktreeId)).toEqual(['origin', 'upstream', 'origin', 'upstream'])
  expect(refs.get(late.worktreeId)).toEqual(['origin', 'upstream'])
  expect(refs.has(disabled.worktreeId)).toBe(false)
  await elapse(60_000)
  expect(readFolderRepoRefsRevision(all.worktreeId)).toBe(2)
  expect(readFolderRepoRefsRevision(late.worktreeId)).toBe(1)
})

it('continues all-remote autofetch after a rejected remote and reloads only repos whose refs moved', async () => {
  const folderRepo = {
    id: 'folder-autofetch-failure',
    path: '/work',
    displayName: 'work',
    badgeColor: 'gray',
    addedAt: 0,
    kind: 'folder' as const
  }
  const folderWorktree = makeWorktree({
    id: 'folder:autofetch-failure',
    repoId: folderRepo.id,
    path: '/work'
  })
  const scoped = (name: string): ScmRepo => {
    const nested = {
      relativePath: name,
      displayName: name,
      depth: 1,
      branch: 'main',
      refreshSettings: { autorefresh: false, autofetch: 'all' as const, autofetchPeriod: 60 }
    }
    const scope = folderNestedRepoScope({
      folderRepo,
      folderWorktree,
      folderPath: '/work',
      repo: nested,
      target: { kind: 'local' },
      executionHostId: 'local'
    })
    if (!scope) {
      throw new Error('Missing folder repo scope')
    }
    return repo(name, { origin: 'nested', scope, nested, worktreeId: scope.worktreeId })
  }
  const moved = scoped('moved')
  const rejected = scoped('rejected')
  const unchanged = scoped('unchanged')
  const repos = [moved, rejected, unchanged]
  const refs = new Map<string, { id: string; name: string; revision: string }[]>()
  refs.set(moved.worktreeId, [
    { id: 'refs/remotes/origin/main', name: 'origin/main', revision: 'a'.repeat(40) }
  ])
  refs.set(rejected.worktreeId, [
    { id: 'refs/remotes/origin/main', name: 'origin/main', revision: 'b'.repeat(40) }
  ])
  refs.set(unchanged.worktreeId, [
    { id: 'refs/remotes/origin/main', name: 'origin/main', revision: 'c'.repeat(40) }
  ])
  vi.mocked(getRuntimeGitRefs).mockImplementation(async ({ worktreeId }) => {
    return refs.get(worktreeId ?? '') ?? []
  })
  vi.mocked(listRuntimeGitRemotes).mockImplementation(async ({ worktreeId }) =>
    worktreeId === moved.worktreeId
      ? [
          { name: 'origin', fetchUrl: null, pushUrl: null },
          { name: 'upstream', fetchUrl: null, pushUrl: null }
        ]
      : [{ name: 'origin', fetchUrl: null, pushUrl: null }]
  )
  const fetched: string[] = []
  vi.mocked(fetchRuntimeGitRemote).mockImplementation(async ({ worktreeId }, remote) => {
    fetched.push(`${worktreeId}:${remote}`)
    if (worktreeId === rejected.worktreeId) {
      throw new Error('first remote unreachable')
    }
    if (worktreeId === moved.worktreeId && remote === 'origin') {
      throw new Error('origin rejected')
    }
    if (worktreeId === moved.worktreeId && remote === 'upstream') {
      refs.set(moved.worktreeId, [
        ...(refs.get(moved.worktreeId) ?? []),
        { id: 'refs/remotes/upstream/topic', name: 'upstream/topic', revision: 'd'.repeat(40) }
      ])
    }
  })
  const readCounts = new Map<string, number>()
  const readBranches = (target: ScmRepo) => async () => {
    readCounts.set(target.worktreeId, (readCounts.get(target.worktreeId) ?? 0) + 1)
    return ['main']
  }
  const settings = { autorefresh: false, autofetch: true, autofetchPeriod: 60 }
  renderHook(() => {
    useScmStatusRefresh({
      scopeKey: 'folder:autofetch-failure',
      repos,
      selectedKeys: [],
      folder: null,
      settings
    })
    useScmViewRepoRead(moved, 0, readBranches(moved), 'failed')
    useScmViewRepoRead(rejected, 0, readBranches(rejected), 'failed')
    useScmViewRepoRead(unchanged, 0, readBranches(unchanged), 'failed')
  })
  await elapse(0)
  expect(readCounts.get(moved.worktreeId)).toBe(1)
  expect(readCounts.get(rejected.worktreeId)).toBe(1)
  expect(readCounts.get(unchanged.worktreeId)).toBe(1)

  await elapse(60_000)
  await elapse(0)
  expect(fetched).toContain(`${moved.worktreeId}:origin`)
  expect(fetched).toContain(`${moved.worktreeId}:upstream`)
  expect(fetched).toContain(`${rejected.worktreeId}:origin`)
  expect(fetched).toContain(`${unchanged.worktreeId}:origin`)
  expect(readFolderRepoRefsRevision(moved.worktreeId)).toBe(1)
  expect(readFolderRepoRefsRevision(rejected.worktreeId)).toBe(0)
  expect(readFolderRepoRefsRevision(unchanged.worktreeId)).toBe(0)
  expect(readCounts.get(moved.worktreeId)).toBe(2)
  expect(readCounts.get(rejected.worktreeId)).toBe(1)
  expect(readCounts.get(unchanged.worktreeId)).toBe(1)
})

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

it('reloads only the project-group owner view whose refs moved', async () => {
  const first = repo('owner-first', {
    origin: 'owner',
    worktreeId: 'runtime:hub::owner::/work/first',
    key: 'runtime:hub::owner-first'
  })
  const second = repo('owner-second', {
    origin: 'owner',
    worktreeId: 'runtime:hub::owner::/work/second',
    key: 'runtime:hub::owner-second'
  })
  const repos = [first, second]
  vi.mocked(resolveWorktreeGitCopy).mockImplementation((_state, worktreeId, hostId) => ({
    hostId: hostId ?? 'local',
    worktreeId,
    connectionId: undefined,
    transport: { kind: 'local' }
  }))
  const revisions = new Map<string, string>([
    [first.worktreeId, 'a'.repeat(40)],
    [second.worktreeId, 'b'.repeat(40)]
  ])
  vi.mocked(getRuntimeGitRefs).mockImplementation(async ({ worktreeId }) => [
    {
      id: 'refs/remotes/origin/topic',
      name: 'origin/topic',
      revision: revisions.get(worktreeId ?? '') ?? ''
    }
  ])
  const reads = new Map<string, number>()
  const readBranches = (target: ScmRepo) => async () => {
    reads.set(target.key, (reads.get(target.key) ?? 0) + 1)
    return ['main']
  }
  renderHook(() => {
    useRefresh(repos)
    useScmViewRepoRead(first, 0, readBranches(first), 'Could not read branches')
    useScmViewRepoRead(second, 0, readBranches(second), 'Could not read branches')
  })
  await elapse(0)
  await elapse(0)
  expect(reads.get(first.key)).toBe(1)
  expect(reads.get(second.key)).toBe(1)
  vi.mocked(refreshGitStatusForWorktree).mockClear()

  revisions.set(first.worktreeId, 'c'.repeat(40))
  await elapse(180_000)
  await elapse(0)
  await elapse(0)

  expect(reads.get(first.key)).toBe(2)
  expect(reads.get(second.key)).toBe(1)
})

it('does not reread an SSH owner when its connection snapshot is briefly missing and returns connected', async () => {
  const targetId = 'missing-ssh'
  const target = repo('missing-ssh', {
    origin: 'owner',
    executionHostId: `ssh:${targetId}`,
    connectionId: targetId
  })
  vi.mocked(resolveWorktreeGitCopy).mockReturnValue({
    hostId: `ssh:${targetId}`,
    worktreeId: target.worktreeId,
    connectionId: targetId,
    transport: { kind: 'local' }
  })
  const connected: SshConnectionState = {
    targetId,
    status: 'connected',
    error: null,
    reconnectAttempt: 0
  }
  useAppStore.setState({
    sshConnectionStates: new Map([[targetId, connected]]),
    sshStateByEnvironment: new Map()
  })
  renderHook(() => useRefresh([target]))
  await elapse(0)
  await elapse(0)
  const readStatus = vi.mocked(refreshGitStatusForWorktree)
  readStatus.mockClear()

  await act(async () => useAppStore.setState({ sshConnectionStates: new Map() }))
  await act(async () =>
    useAppStore.setState({ sshConnectionStates: new Map([[targetId, connected]]) })
  )
  await elapse(3000)

  expect(readStatus).not.toHaveBeenCalled()
})

it('does not reread a paired SSH owner when an unhydrated snapshot becomes connected again', async () => {
  const targetId = 'paired-ssh'
  const target = repo('paired-unhydrated', {
    origin: 'owner',
    target: { kind: 'environment', environmentId: 'hub' },
    connectionId: targetId
  })
  vi.mocked(resolveWorktreeGitCopy).mockReturnValue({
    hostId: 'runtime:hub',
    worktreeId: target.worktreeId,
    connectionId: targetId,
    transport: { kind: 'environment', environmentId: 'hub' }
  })
  const connected: SshConnectionState = {
    targetId,
    status: 'connected',
    error: null,
    reconnectAttempt: 0
  }
  const hydrated = {
    connectionStates: new Map([[targetId, connected]]),
    targetLabels: new Map(),
    targetGenerations: new Map(),
    removedTargetLabels: new Map(),
    targetsHydrated: true
  }
  useAppStore.setState({
    sshConnectionStates: new Map(),
    sshStateByEnvironment: new Map([['hub', hydrated]])
  })
  renderHook(() => useRefresh([target]))
  await elapse(0)
  await elapse(0)
  const readStatus = vi.mocked(refreshGitStatusForWorktree)
  readStatus.mockClear()

  await act(async () =>
    useAppStore.setState({
      sshStateByEnvironment: new Map([
        ['hub', { ...hydrated, targetsHydrated: false, connectionStates: new Map() }]
      ])
    })
  )
  await act(async () =>
    useAppStore.setState({
      sshStateByEnvironment: new Map([['hub', hydrated]])
    })
  )
  await elapse(3000)

  expect(readStatus).not.toHaveBeenCalled()
})
