// @vitest-environment happy-dom
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import type { ScmRepo } from './repos/scm-repo-types'
import type { ScmRepositoriesModel } from './repos/use-scm-repositories'

const mocks = vi.hoisted(() => {
  const storeState: {
    runtimeEnvironments: unknown[]
    activeRepoId: string | null
    activeWorkspaceKey: string
    activeWorktreeId: string
    activeWorkspaceExecutionHostId: string
    settings: { sourceControlViewMode: string } | null
  } = {
    runtimeEnvironments: [],
    activeRepoId: null,
    activeWorkspaceKey: 'worktree:wt-app',
    activeWorktreeId: 'wt-app',
    activeWorkspaceExecutionHostId: 'local',
    settings: { sourceControlViewMode: 'list' }
  }
  const state: {
    model: ScmRepositoriesModel
    worktree: Worktree | null
    repo: Repo | null
    storeState: typeof storeState
  } = {
    model: {
      repos: [],
      scopeKey: 'ws:folder',
      folder: null,
      nestedSupport: 'ready',
      rootRepoSupported: true,
      scan: null,
      disconnected: false,
      refreshSettings: null
    },
    worktree: null,
    repo: null,
    storeState
  }
  return state
})

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name] ?? '')),
  useIntlLocale: () => 'en-US'
}))
vi.mock('@/store/index', () => {
  const subscribe = () => () => {}
  const useAppStore = Object.assign(
    (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
    {
      getState: () => mocks.storeState,
      getInitialState: () => mocks.storeState,
      subscribe,
      subscribeKeys: subscribe
    }
  )
  return { useAppStore }
})
vi.mock('@/store/workspaces/selection/use-selected-worktree', () => ({
  useActiveWorktree: () => mocks.worktree
}))
vi.mock('@/store/repos/use-repository-catalog', () => ({
  useRepoById: () => mocks.repo
}))
vi.mock('@/store/slices/editor/tabs/workspace-editor-files', () => ({}))
vi.mock('@/store/slices/runtime-status/views/use-runtime-status-view', () => ({
  useRuntimeHostStatusViewSelector: () => undefined
}))
vi.mock('../panel/ProjectSecretsMissingBanner', () => ({
  ProjectSecretsMissingBanner: () => null
}))
vi.mock('./repos/use-scm-repositories', () => ({
  useScmRepositories: () => mocks.model
}))
vi.mock('./repos/use-scm-status-refresh', () => ({
  useScmStatusRefresh: () => ({ refreshRepo: async () => {} })
}))
vi.mock('./repositories/repositories-pane-spec', () => ({
  useRepositoriesPaneSpec: () => ({
    id: 'repositories',
    title: 'Repositories',
    visibleByDefault: true,
    children: <div data-testid="repositories-pane-body">Repositories pane body</div>
  })
}))
vi.mock('./changes/scm-changes-repo-node', () => ({
  ScmChangesRepoNode: ({ repo }: { repo: ScmRepo }) => (
    <span data-testid="changes-scope-repo">{repo.name}</span>
  )
}))
vi.mock('./views/scm-views-pane-spec', () => ({
  useScmViewsPaneSpec: () => ({
    id: 'views',
    title: 'Commits',
    visibleByDefault: true,
    children: <div data-testid="views-pane-body">Views pane body</div>
  })
}))
vi.mock('./panes/scm-pane-stack', () => ({
  ScmPaneStack: ({
    panes
  }: {
    panes: readonly { id: string; title: React.ReactNode; children: React.ReactNode }[]
  }) => (
    <div data-testid="scm-pane-stack">
      {panes.map((pane) => (
        <section key={pane.id} data-scm-pane-id={pane.id}>
          <span>{pane.title}</span>
          {pane.children}
        </section>
      ))}
    </div>
  )
}))
vi.mock('./repos/scm-owner-status-observers', () => ({
  ScmOwnerStatusObservers: () => null
}))

import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import ScmPanel from './scm-panel'

const GIT_REPO: Repo = {
  id: 'repo-app',
  path: '/work/app',
  displayName: 'app',
  badgeColor: '#000',
  addedAt: 1,
  kind: 'git',
  executionHostId: 'local'
}
const FOLDER_REPO: Repo = {
  id: 'repo-folder',
  path: '/work/folder',
  displayName: 'folder',
  badgeColor: '#000',
  addedAt: 1,
  kind: 'folder',
  executionHostId: 'local'
}

function makeRepo(name: string, origin: ScmRepo['origin']): ScmRepo {
  return {
    key: `local::${origin}:${name}`,
    origin,
    kind: 'repository',
    scope: null,
    worktreeId: `wt-${name}`,
    worktreePath: `/work/${name}`,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name,
    pathLabel: name,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: origin !== 'nested',
    nested:
      origin === 'nested'
        ? { relativePath: name, displayName: name, depth: 1, branch: 'main' }
        : null,
    initialBranch: 'main'
  }
}

function baseModel(overrides: Partial<ScmRepositoriesModel> = {}): ScmRepositoriesModel {
  return {
    repos: [],
    scopeKey: 'ws:folder',
    folder: null,
    nestedSupport: 'ready',
    rootRepoSupported: true,
    scan: null,
    disconnected: false,
    refreshSettings: null,
    ...overrides
  }
}

beforeEach(() => {
  window.localStorage.clear()
  useScmViewStore.setState({
    scopeKey: null,
    persistKey: null,
    repos: [],
    requestedSelection: [],
    requestedActive: null,
    anchorKey: null
  })
  mocks.model = baseModel()
  mocks.worktree = makeWorktree({
    id: 'wt-app',
    repoId: GIT_REPO.id,
    path: GIT_REPO.path,
    hostId: 'local'
  })
  mocks.repo = GIT_REPO
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  useScmViewStore.setState({
    scopeKey: null,
    persistKey: null,
    repos: [],
    requestedSelection: [],
    requestedActive: null,
    anchorKey: null
  })
  vi.clearAllMocks()
})

const SCM_SCOPE_KEY = 'local\0wt-app'

function publishSelection(repos: readonly ScmRepo[], selectedKeys: readonly string[]): void {
  useScmViewStore.getState().publishRepos({ key: SCM_SCOPE_KEY, persistKey: SCM_SCOPE_KEY }, repos)
  selectedKeys.forEach((key, index) => {
    useScmViewStore.getState().selectRepo(key, index === 0 ? 'single' : 'toggle')
  })
}

const SINGLE_REPO = makeRepo('single', 'workspace')
const OWNER_REPO = makeRepo('owner', 'owner')
const SECOND_OWNER_REPO = makeRepo('second', 'owner')
const NESTED_ONE_REPO = makeRepo('nested-one', 'nested')
const NESTED_TWO_REPO = makeRepo('nested-two', 'nested')

describe('ScmPanel workspace panes and repository scope', () => {
  it.each([
    ['a single repository', [SINGLE_REPO], [SINGLE_REPO.key], ['single']],
    ['project group owner members', [OWNER_REPO, SECOND_OWNER_REPO], [OWNER_REPO.key], ['owner']],
    [
      'a folder of nested repositories',
      [NESTED_ONE_REPO, NESTED_TWO_REPO],
      [NESTED_ONE_REPO.key, NESTED_TWO_REPO.key],
      ['nested-one', 'nested-two']
    ]
  ] as const)(
    'renders Repositories, Changes and Views and shows only selected repositories in Changes for %s',
    async (_label, repos, selectedKeys, expectedRepos) => {
      mocks.model = baseModel({ repos: [...repos], scopeKey: 'ws:scope' })
      publishSelection(repos, selectedKeys)
      render(<ScmPanel />)

      const stack = screen.getByTestId('scm-pane-stack')
      expect(stack.querySelector('[data-scm-pane-id="repositories"]')?.textContent).toContain(
        'Repositories'
      )
      expect(stack.querySelector('[data-scm-pane-id="changes"]')?.textContent).toContain('Changes')
      expect(stack.querySelector('[data-scm-pane-id="views"]')?.textContent).toContain('Commits')
      const shown = await screen.findAllByTestId('changes-scope-repo')
      expect(shown.map((node) => node.textContent)).toEqual(expectedRepos)
    }
  )
})

describe('ScmPanel without a Task Folder repository choice', () => {
  it.each([
    ['an ordinary folder workspace', FOLDER_REPO, {}],
    [
      'a Git checkout that is its Task Folder’s only repository',
      GIT_REPO,
      {
        taskFolderRoot: '/work/task',
        taskFolderMembers: [
          {
            memberId: 'app',
            displayName: 'app',
            kind: 'git' as const,
            sourcePath: '/src/app',
            checkoutPath: '/work/task/app',
            relativePath: 'app'
          }
        ]
      }
    ]
  ])('shows the panes and no picker for %s', (_label, repo, task) => {
    mocks.worktree = makeWorktree({
      id: 'wt-app',
      repoId: repo.id,
      path: repo.path,
      hostId: 'local',
      ...task
    })
    mocks.repo = repo
    mocks.model = baseModel({ repos: [NESTED_ONE_REPO], scopeKey: 'ws:scope' })
    render(<ScmPanel />)

    expect(screen.getByTestId('scm-pane-stack')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Select repository/ })).toBeNull()
  })
})
