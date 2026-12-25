// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type {
  Project,
  ProjectHostSetup,
  ProjectMember
} from '../../../../../shared/project/project-types'
import type {
  MultiRepoRepositoryStatus,
  MultiRepoWorkspaceStatusSnapshot
} from '../../../../../shared/project/source-control/multi-repo-source-control-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'

// Everything below the panel's choice between panes and overview stays out of the way.
vi.mock('../source-control/scm/repos/use-scm-repositories', () => ({
  useScmRepositories: () => ({
    repos: [],
    scopeKey: 'folder:shop',
    folder: { folderPath: '/src/shop' },
    nestedSupport: 'ready',
    rootRepoSupported: true,
    scan: null,
    disconnected: false,
    refreshSettings: null
  })
}))
vi.mock('../source-control/scm/repos/use-scm-status-refresh', () => ({
  useScmStatusRefresh: () => ({ refreshRepo: async () => {} })
}))
vi.mock('../source-control/scm/repositories/repositories-pane-spec', () => ({
  useRepositoriesPaneSpec: () => ({ id: 'repositories', title: 'Repositories', children: null })
}))
vi.mock('../source-control/scm/changes/use-scm-changes-pane', () => ({
  useScmChangesPane: () => ({ title: 'Changes', children: null })
}))
vi.mock('../source-control/scm/views/scm-views-pane-spec', () => ({
  useScmViewsPaneSpec: () => ({ id: 'views', title: 'Views', children: null })
}))
vi.mock('../source-control/scm/panes/scm-pane-stack', () => ({
  ScmPaneStack: () => <div data-testid="writable-panes" />
}))
vi.mock('../source-control/scm/repos/scm-owner-status-observers', () => ({
  ScmOwnerStatusObservers: () => null
}))

import ScmPanel from '../source-control/scm/scm-panel'
import { useOriginalFolderProject } from './use-original-folder-project'

const SHOP: Repo = {
  id: 'repo-shop',
  path: '/src/shop',
  displayName: 'shop',
  badgeColor: '#000',
  addedAt: 1,
  kind: 'folder'
}
const API: Repo = { ...SHOP, id: 'repo-api', path: '/src/api', displayName: 'api', kind: 'git' }
const MAIN = makeWorktree({
  id: 'repo-shop::/src/shop',
  repoId: SHOP.id,
  path: SHOP.path,
  hostId: 'local',
  isMainWorktree: true
})
const API_MEMBER: ProjectMember = {
  id: 'm-api',
  kind: 'git',
  displayName: 'api',
  repoId: 'repo-api'
}
const WEB_MEMBER: ProjectMember = {
  id: 'm-web',
  kind: 'git',
  displayName: 'web',
  sourcePath: '/src/web',
  sourceHostId: 'local'
}
const DOCS_MEMBER: ProjectMember = { id: 'm-docs', kind: 'folder', displayName: 'docs' }
const SETUP: ProjectHostSetup = {
  id: 'setup-shop',
  projectId: 'project-shop',
  hostId: 'local',
  repoId: SHOP.id,
  path: SHOP.path,
  displayName: 'shop',
  setupState: 'ready',
  setupMethod: 'imported-existing-folder',
  createdAt: 1,
  updatedAt: 1
}

type Shown = {
  repo?: Partial<Repo>
  worktree?: Partial<Worktree>
  setup?: Partial<ProjectHostSetup>
  members?: ProjectMember[]
}

function seedProject({ repo, worktree, setup, members = [API_MEMBER] }: Shown = {}) {
  const shownRepo = { ...SHOP, ...repo }
  const shownWorktree = { ...MAIN, ...worktree }
  const project: Project = {
    id: 'project-shop',
    displayName: 'shop',
    badgeColor: '#000',
    sourceRepoIds: [SHOP.id],
    members,
    createdAt: 1,
    updatedAt: 1
  }
  useAppStore.setState({
    repos: [shownRepo, API],
    projects: [project],
    projectHostSetups: [{ ...SETUP, ...setup }],
    worktreesByRepo: { [SHOP.id]: [shownWorktree] },
    activeRepoId: SHOP.id,
    activeWorktreeId: shownWorktree.id,
    activeWorkspaceKey: `worktree:${shownWorktree.id}`,
    activeWorkspaceExecutionHostId: 'local'
  })
  return { repo: shownRepo, worktree: shownWorktree, project }
}

function showProject(shown?: Shown): void {
  seedProject(shown)
  render(<ScmPanel />)
}

type Scan = {
  args: Parameters<typeof window.api.projects.getMultiRepoStatus>[0]
  resolve: (snapshot: MultiRepoWorkspaceStatusSnapshot) => void
  reject: (error: Error) => void
}
let scans: Scan[] = []

async function answer(scan: Scan, repositories: Partial<MultiRepoRepositoryStatus>[]) {
  await act(async () =>
    scan.resolve({
      workspaceRoot: SHOP.path,
      totalChangedFiles: 0,
      scannedAt: 1,
      repositories: repositories.map((repository) => ({
        rootPath: `/src/${repository.displayName}`,
        relativePath: '',
        displayName: '',
        branch: 'main',
        upstream: null,
        ahead: 0,
        behind: 0,
        changes: [],
        ...repository
      }))
    })
  )
}

const refreshButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Refresh repositories' })

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  scans = []
  Object.assign(window, {
    api: {
      projects: {
        getMultiRepoStatus: (args: Scan['args']) =>
          new Promise<MultiRepoWorkspaceStatusSnapshot>((resolve, reject) => {
            scans.push({ args, resolve, reject })
          })
      }
    }
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  Reflect.deleteProperty(window, '__ORCA_WEB_CLIENT__')
})

describe('original checkouts of a multi-repo project', () => {
  it('replaces the writable panes for the local original folder', async () => {
    showProject()
    expect(screen.queryByTestId('writable-panes')).toBeNull()

    await answer(scans[0], [{ memberId: 'm-api', displayName: 'api', branch: 'release/2' }])

    expect(screen.getByText('release/2')).toBeTruthy()
  })

  it.each<[string, Shown]>([
    ['a workspace created from the project', { worktree: { isMainWorktree: false } }],
    ['a task folder', { worktree: { taskFolderRoot: '/work/task' } }],
    ['a git repository', { repo: { kind: 'git' } }],
    ['a folder on an SSH host', { repo: { connectionId: 'ssh-1' } }],
    ['a folder on a paired server', { repo: { executionHostId: 'runtime:env-1' } }],
    ['a checkout on another host', { worktree: { hostId: 'runtime:env-1' } }],
    ['a WSL folder', { repo: { path: '\\\\wsl.localhost\\Ubuntu\\src\\shop' } }],
    ['a folder set up on another host only', { setup: { hostId: 'runtime:env-1' } }],
    ['a folder outside any project', { setup: { repoId: 'repo-other' } }],
    ['a project without git members', { members: [DOCS_MEMBER] }]
  ])('has no original checkouts to show for %s', (_label, shown) => {
    const { repo, worktree } = seedProject(shown)
    const { result } = renderHook(() => useOriginalFolderProject(repo, worktree))
    expect(result.current).toBeNull()
  })

  it('has original checkouts to show for the local original folder', () => {
    const { repo, worktree, project } = seedProject({ members: [DOCS_MEMBER, API_MEMBER] })
    const { result } = renderHook(() => useOriginalFolderProject(repo, worktree))
    expect(result.current).toEqual(project)
  })

  it('keeps the writable panes in a workspace created from the project', () => {
    showProject({ worktree: { isMainWorktree: false } })
    expect(screen.getByTestId('writable-panes')).toBeTruthy()
    expect(scans).toEqual([])
  })

  it('keeps the writable panes in the web client', () => {
    Object.assign(window, { __ORCA_WEB_CLIENT__: true })
    showProject()
    expect(screen.getByTestId('writable-panes')).toBeTruthy()
  })

  it('reads only the git members that have a local checkout, and names the others', async () => {
    showProject({
      members: [
        API_MEMBER,
        WEB_MEMBER,
        DOCS_MEMBER,
        { ...WEB_MEMBER, id: 'm-far', displayName: 'far', sourceHostId: 'runtime:env-1' },
        { ...WEB_MEMBER, id: 'm-wsl', displayName: 'wsl', sourcePath: '\\\\wsl$\\Ubuntu\\src\\wsl' }
      ]
    })
    expect(scans.map((scan) => scan.args)).toEqual([
      {
        workspaceRoot: '/src/shop',
        discoverNested: false,
        explicitMembers: [
          {
            memberId: 'm-api',
            displayName: 'api',
            kind: 'git',
            sourcePath: '/src/api',
            checkoutPath: '/src/api',
            relativePath: 'api'
          },
          {
            memberId: 'm-web',
            displayName: 'web',
            kind: 'git',
            sourcePath: '/src/web',
            checkoutPath: '/src/web',
            relativePath: 'web'
          }
        ]
      }
    ])

    // `web` was requested but its folder is gone.
    await answer(scans[0], [{ memberId: 'm-api', displayName: 'api' }])

    expect(screen.getAllByText(/ is unavailable$/).map((line) => line.textContent)).toEqual([
      'web is unavailable',
      'far is unavailable',
      'wsl is unavailable'
    ])
  })

  it('reads again on refresh and shows only the new result', async () => {
    showProject()
    expect(refreshButton().disabled).toBe(true)
    await answer(scans[0], [{ memberId: 'm-api', displayName: 'api', branch: 'before' }])

    fireEvent.click(refreshButton())
    expect(refreshButton().disabled).toBe(true)
    expect(screen.queryByText('before')).toBeNull()
    expect(scans).toHaveLength(2)
    await answer(scans[1], [{ memberId: 'm-api', displayName: 'api', branch: 'after' }])

    expect(screen.getByText('after')).toBeTruthy()
    expect(refreshButton().disabled).toBe(false)
  })

  it('shows why the read failed and recovers on refresh', async () => {
    showProject()
    await act(async () =>
      scans[0].reject(
        new Error("Error invoking remote method 'projects:getMultiRepoStatus': Error: disk offline")
      )
    )
    expect(screen.getByRole('alert').textContent).toBe('disk offline')

    fireEvent.click(refreshButton())
    await answer(scans[1], [{ memberId: 'm-api', displayName: 'api', branch: 'main' }])

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('main')).toBeTruthy()
  })

  it('starts a workspace from this project on this machine', () => {
    showProject()
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }))

    const { activeModal, modalData } = useAppStore.getState()
    expect(activeModal).toBe('new-workspace-composer')
    expect(modalData).toEqual({
      initialRepoId: 'repo-shop',
      initialWorkspaceTarget: {
        projectId: 'project-shop',
        hostId: 'local',
        projectHostSetupId: 'setup-shop'
      },
      telemetrySource: 'sidebar'
    })
  })
})
