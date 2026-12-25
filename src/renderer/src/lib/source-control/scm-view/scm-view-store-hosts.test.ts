// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import {
  loadScmWorkspaceLayout,
  scmLayoutScopeKey,
  type ScmWorkspaceLayout
} from './scm-layout-persistence'
import {
  resolveScmSelection,
  selectScmPersistKey,
  selectScmScopeKey,
  useScmViewStore
} from './scm-view-store'

function repo(key: string): ScmRepo {
  return {
    key,
    origin: 'workspace',
    kind: 'repository',
    scope: null,
    worktreeId: `wt:${key}`,
    worktreePath: `/work/${key}`,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name: key,
    pathLabel: key,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: null,
    initialBranch: 'main'
  }
}

function selection() {
  const state = useScmViewStore.getState()
  return resolveScmSelection(state.repos, state.requestedSelection, state.requestedActive)
}

function setActiveWorkspace(hostId: ExecutionHostId | null): void {
  useAppStore.setState({
    activeWorktreeId: 'ws-shared',
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: hostId === null ? null : hostId,
    worktreesByRepo: {},
    repos: []
  })
}

function publishForActiveWorkspace(repos: readonly ScmRepo[]): void {
  const state = useAppStore.getState()
  useScmViewStore
    .getState()
    .publishRepos(
      selectScmScopeKey(state) === null
        ? null
        : { key: selectScmScopeKey(state) ?? '', persistKey: selectScmPersistKey(state) },
      repos
    )
}

beforeEach(() => {
  window.localStorage.clear()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
})

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
})

describe('workspace selection and layout scope', () => {
  it('isolates the same workspace id on different hosts and restores each host selection', () => {
    const localRepo = repo('local-a')
    const localOther = repo('local-b')
    setActiveWorkspace('local')
    expect(selectScmScopeKey(useAppStore.getState())).toBe('local\0ws-shared')
    expect(selectScmPersistKey(useAppStore.getState())).toBe(
      scmLayoutScopeKey('local', 'ws-shared')
    )
    publishForActiveWorkspace([localRepo, localOther])
    useScmViewStore.getState().selectRepo('local-b', 'single')
    useScmViewStore.getState().selectRepo('local-a', 'toggle')

    const remoteHost = toRuntimeExecutionHostId('env-1')
    setActiveWorkspace(remoteHost)
    expect(selectScmScopeKey(useAppStore.getState())).toBe(`${remoteHost}\0ws-shared`)
    expect(selectScmPersistKey(useAppStore.getState())).toBe(
      scmLayoutScopeKey(remoteHost, 'ws-shared')
    )
    publishForActiveWorkspace([repo('remote-a'), repo('remote-b')])
    useScmViewStore.getState().selectRepo('remote-b', 'single')

    expect(window.localStorage.getItem('orca.scm.layout.v1')).toContain(
      JSON.stringify(scmLayoutScopeKey('local', 'ws-shared'))
    )
    expect(window.localStorage.getItem('orca.scm.layout.v1')).toContain(
      JSON.stringify(scmLayoutScopeKey(remoteHost, 'ws-shared'))
    )

    setActiveWorkspace('local')
    publishForActiveWorkspace([localRepo, localOther])
    expect(selection()).toEqual({
      selectedKeys: ['local-b', 'local-a'],
      activeKey: 'local-a'
    })

    setActiveWorkspace(remoteHost)
    publishForActiveWorkspace([repo('remote-a'), repo('remote-b')])
    expect(selection()).toEqual({ selectedKeys: ['remote-b'], activeKey: 'remote-b' })
  })

  it('uses no persistence key and neither reads nor writes storage while the host is unresolved', () => {
    setActiveWorkspace(null)
    useAppStore.setState({ activeWorktreeId: 'ws-unknown-host', activeWorkspaceKey: null })
    expect(selectScmScopeKey(useAppStore.getState())).toBe('\0ws-unknown-host')
    expect(selectScmPersistKey(useAppStore.getState())).toBeNull()

    const getItem = vi.spyOn(Storage.prototype, 'getItem')
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    publishForActiveWorkspace([repo('unresolved-a'), repo('unresolved-b')])
    useScmViewStore.getState().selectRepo('unresolved-b', 'single')
    useScmViewStore.getState().focusRepo('unresolved-a')

    expect(selection()).toEqual({ selectedKeys: ['unresolved-b'], activeKey: 'unresolved-a' })
    expect(getItem).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    expect(window.localStorage.getItem('orca.scm.layout.v1')).toBeNull()
  })

  it('drops the historical Views repository filter and unknown layout fields on read', () => {
    const scope = scmLayoutScopeKey('local', 'folder:ws')
    const stored = {
      paneScrollTops: { repositories: 22 },
      views: {
        current: 'branches',
        repoFilter: ['repo-a'],
        repoSelection: { selected: ['repo-a'] },
        lastRepo: 'repo-a'
      },
      selectedRepoKeys: ['repo-b'],
      obsoleteField: true
    }
    window.localStorage.setItem('orca.scm.layout.v1', JSON.stringify({ [scope]: stored }))

    const layout: ScmWorkspaceLayout = loadScmWorkspaceLayout(scope)
    expect(layout).toStrictEqual({
      paneScrollTops: { repositories: 22 },
      views: { current: 'branches' },
      selectedRepoKeys: ['repo-b']
    })
    expect('repoFilter' in (layout.views ?? {})).toBe(false)
    expect('obsoleteField' in layout).toBe(false)

    setActiveWorkspace('local')
    useAppStore.setState({ activeWorktreeId: 'ws-shared' })
    // The persisted scope above belongs to another workspace; publish the folder scope explicitly.
    useScmViewStore
      .getState()
      .publishRepos({ key: scope, persistKey: scope }, [repo('repo-a'), repo('repo-b')])
    expect(selection()).toEqual({ selectedKeys: ['repo-b'], activeKey: 'repo-b' })
  })
})
