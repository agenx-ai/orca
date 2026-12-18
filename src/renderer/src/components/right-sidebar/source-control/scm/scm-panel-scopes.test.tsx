// @vitest-environment happy-dom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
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
    snapshot: unknown
    status: ReturnType<typeof vi.fn>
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
    snapshot: null,
    status: vi.fn(),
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
vi.mock('../panel/TaskFolderPrStatusBadge', () => ({
  TaskFolderPrStatusBadge: () => null
}))
vi.mock('../panel/TaskFolderRepoCard', () => ({
  TaskFolderRepoCard: ({ repo }: { repo: { displayName: string; rootPath: string } }) => (
    <div data-testid="task-folder-repo" data-root={repo.rootPath}>
      {repo.displayName}
    </div>
  )
}))
vi.mock('../../../wsl-host-stopped/use-stopped-wsl-host', () => ({
  useWslHostReadOutage: () => null
}))
vi.mock('@/runtime/host/display/execution-host-display-label', () => ({
  selectExecutionHostDisplayLabel: () => 'Host'
}))
vi.mock('@/runtime/hosts/display/execution-host-display-label', () => ({
  selectExecutionHostDisplayLabel: () => 'Host'
}))
vi.mock('@/runtime/source-control/git/runtime-task-folder-client', async (importOriginal) => {
  const actual = await importOriginal<object>()
  return { ...actual, getTaskFolderStatus: mocks.status }
})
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
  mocks.snapshot = {
    workspaceRoot: '/work/task',
    repositories: [
      {
        rootPath: '/work/task/api',
        relativePath: 'api',
        displayName: 'api',
        branch: 'feature',
        upstream: null,
        ahead: 0,
        behind: 0,
        changes: []
      }
    ],
    totalChangedFiles: 0,
    scannedAt: 1
  }
  mocks.status.mockResolvedValue(mocks.snapshot)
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

describe('ScmPanel Task Folder anchors', () => {
  it('mounts the folder anchor without the three panes and keeps offline status visible', async () => {
    const taskWorktree = makeWorktree({
      id: 'folder-anchor',
      repoId: FOLDER_REPO.id,
      path: '/work/task',
      hostId: 'local',
      taskFolderRoot: '/work/task',
      taskFolderMembers: [
        {
          memberId: 'api',
          displayName: 'api',
          kind: 'git',
          sourcePath: '/src/api',
          checkoutPath: '/work/task/api',
          relativePath: 'api'
        }
      ]
    })
    mocks.worktree = taskWorktree
    mocks.repo = FOLDER_REPO
    mocks.model = baseModel({ repos: [makeRepo('api', 'nested')], scopeKey: 'folder:task' })
    render(
      <TooltipProvider>
        <ScmPanel />
      </TooltipProvider>
    )

    expect(await screen.findByTestId('task-folder-repo')).toHaveProperty('textContent', 'api')
    expect(screen.queryByTestId('scm-pane-stack')).toBeNull()
    expect(screen.queryByTestId('repositories-pane-body')).toBeNull()
    expect(screen.queryByTestId('changes-pane-body')).toBeNull()

    mocks.status.mockRejectedValue(new Error('host offline'))
    cleanup()
    render(
      <TooltipProvider>
        <ScmPanel />
      </TooltipProvider>
    )
    expect(await screen.findByText(/Couldn't read this Task Folder's repositories/)).toBeTruthy()
    expect(screen.queryByTestId('scm-pane-stack')).toBeNull()
  })

  it('mounts the Git anchor with the panes inside the unified component, no top banner, and an offline inline fallback', async () => {
    const taskWorktree = makeWorktree({
      id: 'git-anchor',
      repoId: GIT_REPO.id,
      path: '/work/task/app',
      hostId: 'local',
      taskFolderRoot: '/work/task',
      taskFolderMembers: [
        {
          memberId: 'app',
          displayName: 'app',
          kind: 'git',
          sourcePath: '/src/app',
          checkoutPath: '/work/task/app',
          relativePath: 'app'
        },
        {
          memberId: 'api',
          displayName: 'api',
          kind: 'git',
          sourcePath: '/src/api',
          checkoutPath: '/work/task/api',
          relativePath: 'api'
        }
      ]
    })
    mocks.worktree = taskWorktree
    mocks.repo = GIT_REPO
    mocks.snapshot = {
      workspaceRoot: '/work/task',
      repositories: [
        {
          rootPath: '/work/task/app',
          relativePath: 'app',
          displayName: 'app',
          branch: 'feature',
          upstream: null,
          ahead: 0,
          behind: 0,
          changes: []
        },
        {
          rootPath: '/work/task/api',
          relativePath: 'api',
          displayName: 'api',
          branch: 'main',
          upstream: null,
          ahead: 0,
          behind: 0,
          changes: []
        }
      ],
      totalChangedFiles: 0,
      scannedAt: 1
    }
    mocks.status.mockResolvedValue(mocks.snapshot)
    mocks.model = baseModel({
      repos: [makeRepo('app', 'workspace')],
      scopeKey: 'ws:git-anchor',
      disconnected: true
    })
    render(
      <TooltipProvider>
        <ScmPanel />
      </TooltipProvider>
    )

    expect(
      (await screen.findAllByTestId('task-folder-repo')).map((node) => node.textContent)
    ).toEqual(['app', 'api'])
    fireEvent.pointerDown(screen.getByRole('button', { name: 'All repos' }), {
      button: 0,
      pointerType: 'mouse'
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: /app/ }))
    await waitFor(() => expect(screen.getByTestId('scm-pane-stack')).toBeTruthy())
    expect(screen.queryByTestId('folder-repos-disconnected')).toBeNull()

    mocks.status.mockRejectedValue(new Error('host offline'))
    cleanup()
    render(
      <TooltipProvider>
        <ScmPanel />
      </TooltipProvider>
    )
    expect(
      await screen.findByText(
        /This Task Folder's other repositories couldn't be read: host offline/
      )
    ).toBeTruthy()
    expect(screen.getByTestId('scm-pane-stack')).toBeTruthy()
    expect(screen.queryByTestId('folder-repos-disconnected')).toBeNull()
  })
})
