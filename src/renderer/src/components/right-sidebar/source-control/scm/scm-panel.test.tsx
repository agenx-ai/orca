// @vitest-environment happy-dom

import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { create } from 'zustand'
import { useAppStore } from '@/store/index'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { toRuntimeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { ScmFolderRoot } from './repos/use-scm-folder-root'
import type { ScmRepositoriesModel } from './repos/use-scm-repositories'
import type { ScmRepo } from './repos/scm-repo-types'

const FOLDER_HOST_ID = toRuntimeExecutionHostId('env-104')

const FOLDER_REPO: Repo = {
  id: 'folder-repo-1',
  path: '/workspace/monorepo',
  displayName: 'monorepo',
  badgeColor: '#000',
  addedAt: 1,
  kind: 'folder',
  executionHostId: FOLDER_HOST_ID
}

const FOLDER_WORKTREE = makeWorktree({
  id: 'folder-repo-1::/workspace/monorepo',
  repoId: FOLDER_REPO.id,
  path: FOLDER_REPO.path,
  hostId: FOLDER_HOST_ID
})

function makeFolderRoot(overrides: Partial<ScmFolderRoot> = {}): ScmFolderRoot {
  return {
    folderRepo: FOLDER_REPO,
    folderWorktree: FOLDER_WORKTREE,
    folderPath: FOLDER_REPO.path,
    executionHostId: toRuntimeExecutionHostId('env-104'),
    target: { kind: 'environment', environmentId: 'env-104' },
    directSsh: false,
    ...overrides
  }
}

function makeRepo(name: string): ScmRepo {
  return {
    key: `runtime:env-104::nested:${name}`,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: `nested:${name}`,
    worktreePath: `/workspace/monorepo/${name}`,
    executionHostId: toRuntimeExecutionHostId('env-104'),
    connectionId: null,
    target: { kind: 'environment', environmentId: 'env-104' },
    name,
    pathLabel: name,
    hostLabel: 'PVE 104',
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: { relativePath: name, displayName: name, depth: 1, branch: 'main' },
    initialBranch: 'main'
  }
}

function makeModel(overrides: Partial<ScmRepositoriesModel> = {}): ScmRepositoriesModel {
  return {
    repos: [makeRepo('app')],
    scopeKey: 'folder:workspace-1',
    folder: makeFolderRoot(),
    nestedSupport: 'ready',
    rootRepoSupported: true,
    scan: null,
    disconnected: false,
    refreshSettings: null,
    ...overrides
  }
}

const useMockModelStore = create<{ model: ScmRepositoriesModel }>(() => ({
  model: makeModel()
}))

vi.mock('./repos/use-scm-repositories', () => ({
  useScmRepositories: () => useMockModelStore((state) => state.model)
}))

vi.mock('./repos/use-scm-status-refresh', () => ({
  useScmStatusRefresh: () => ({ refreshRepo: async () => {} })
}))

vi.mock('./repositories/repositories-pane-spec', () => ({
  useRepositoriesPaneSpec: () => ({
    id: 'repositories',
    title: 'Repositories',
    visibleByDefault: true,
    children: <div data-testid="mock-repos-pane" />
  })
}))

vi.mock('./changes/use-scm-changes-pane', () => ({
  useScmChangesPane: () => ({
    title: 'Changes',
    visibleByDefault: true,
    children: <div data-testid="mock-changes-pane" />
  })
}))

vi.mock('./views/scm-views-pane-spec', () => ({
  useScmViewsPaneSpec: () => ({
    id: 'views',
    title: 'Views',
    visibleByDefault: false,
    children: <div data-testid="mock-views-pane" />
  })
}))

vi.mock('./panes/scm-pane-stack', () => ({
  ScmPaneStack: () => <div data-testid="mock-scm-pane-stack" />
}))

vi.mock('./repos/scm-owner-status-observers', () => ({
  ScmOwnerStatusObservers: () => null
}))

vi.mock('../panel/ProjectSecretsMissingBanner', () => ({
  ProjectSecretsMissingBanner: () => null
}))

vi.mock('../panel/use-task-folder-source-control-route', () => ({
  useTaskFolderSourceControlRoute: () => null
}))

import ScmPanel from './scm-panel'

const INITIAL_ENVIRONMENTS = useAppStore.getState().runtimeEnvironments

beforeEach(() => {
  useMockModelStore.setState({ model: makeModel() })
  useAppStore.setState({
    runtimeEnvironments: [publicRuntimeEnvironment({ id: 'env-104', name: 'PVE 104' })]
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState({ runtimeEnvironments: INITIAL_ENVIRONMENTS })
  useMockModelStore.setState({ model: makeModel() })
})

describe('ScmPanel top banners', () => {
  it('shows the disconnected banner when the host is disconnected and clears it on reconnect', () => {
    useMockModelStore.setState({
      model: makeModel({ disconnected: true, nestedSupport: 'ready' })
    })
    render(<ScmPanel />)

    expect(screen.getByTestId('folder-repos-disconnected').textContent).toContain(
      'The host is disconnected'
    )
    expect(screen.queryByTestId('scm-host-upgrade')).toBeNull()
    expect(screen.queryByTestId('scm-direct-ssh-unsupported')).toBeNull()

    act(() => {
      useMockModelStore.setState({
        model: makeModel({ disconnected: false, nestedSupport: 'ready' })
      })
    })

    expect(screen.queryByTestId('folder-repos-disconnected')).toBeNull()
    expect(screen.queryByTestId('scm-host-upgrade')).toBeNull()
    expect(screen.queryByTestId('scm-direct-ssh-unsupported')).toBeNull()
  })

  it('shows the host-upgrade banner with the environment name and clears it once capability is ready', () => {
    useMockModelStore.setState({
      model: makeModel({ disconnected: false, nestedSupport: 'host-upgrade' })
    })
    render(<ScmPanel />)

    const upgrade = screen.getByTestId('scm-host-upgrade')
    expect(upgrade.textContent).toContain('Update Orca on PVE 104')
    expect(screen.queryByTestId('folder-repos-disconnected')).toBeNull()
    expect(screen.queryByTestId('scm-direct-ssh-unsupported')).toBeNull()

    act(() => {
      useAppStore.setState({ runtimeEnvironments: [] })
    })
    expect(screen.getByTestId('scm-host-upgrade').textContent).toContain('Update Orca on the host')

    act(() => {
      useMockModelStore.setState({
        model: makeModel({ disconnected: false, nestedSupport: 'ready' })
      })
    })
    expect(screen.queryByTestId('scm-host-upgrade')).toBeNull()
  })

  it('shows only the direct-SSH unsupported banner even when disconnected, and hides it when supported', () => {
    useMockModelStore.setState({
      model: makeModel({
        folder: makeFolderRoot({ target: null, directSsh: true }),
        nestedSupport: 'direct-ssh',
        disconnected: true
      })
    })
    render(<ScmPanel />)

    expect(screen.getByTestId('scm-direct-ssh-unsupported').textContent).toContain(
      'direct SSH hosts'
    )
    expect(screen.queryByTestId('folder-repos-disconnected')).toBeNull()
    expect(screen.queryByTestId('scm-host-upgrade')).toBeNull()

    act(() => {
      useMockModelStore.setState({
        model: makeModel({
          folder: makeFolderRoot({ target: { kind: 'environment', environmentId: 'env-104' } }),
          nestedSupport: 'ready',
          disconnected: false
        })
      })
    })
    expect(screen.queryByTestId('scm-direct-ssh-unsupported')).toBeNull()
    expect(screen.queryByTestId('folder-repos-disconnected')).toBeNull()
    expect(screen.queryByTestId('scm-host-upgrade')).toBeNull()
  })

  it('shows disconnected and host-upgrade together on an older disconnected host and removes each upon recovery', () => {
    useMockModelStore.setState({
      model: makeModel({ disconnected: true, nestedSupport: 'host-upgrade' })
    })
    render(<ScmPanel />)

    expect(screen.getByTestId('folder-repos-disconnected')).not.toBeNull()
    expect(screen.getByTestId('scm-host-upgrade')).not.toBeNull()
    expect(screen.queryByTestId('scm-direct-ssh-unsupported')).toBeNull()

    act(() => {
      useMockModelStore.setState({
        model: makeModel({ disconnected: false, nestedSupport: 'host-upgrade' })
      })
    })
    expect(screen.queryByTestId('folder-repos-disconnected')).toBeNull()
    expect(screen.getByTestId('scm-host-upgrade')).not.toBeNull()

    act(() => {
      useMockModelStore.setState({
        model: makeModel({ disconnected: false, nestedSupport: 'ready' })
      })
    })
    expect(screen.queryByTestId('folder-repos-disconnected')).toBeNull()
    expect(screen.queryByTestId('scm-host-upgrade')).toBeNull()
  })
})
