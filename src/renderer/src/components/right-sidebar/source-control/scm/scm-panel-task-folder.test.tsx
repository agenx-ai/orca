// @vitest-environment happy-dom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import type * as TaskFolderClientModule from '@/runtime/source-control/git/runtime-task-folder-client'
import { useAppStore } from '@/store/index'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import type { TaskFolderMemberCheckout } from '../../../../../../shared/project/task-folder/task-folder-types'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { ScmRepo } from './repos/scm-repo-types'

type TaskFolderClient = typeof TaskFolderClientModule

const mocks = vi.hoisted(() => ({
  status: vi.fn<TaskFolderClient['getTaskFolderStatus']>(),
  commit: vi.fn<TaskFolderClient['commitTaskFolderMember']>(),
  push: vi.fn<TaskFolderClient['pushTaskFolderMember']>(),
  ordinaryCommit: vi.fn()
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback,
  useIntlLocale: () => 'en-US'
}))
vi.mock('@/runtime/source-control/git/runtime-task-folder-client', async (importOriginal) => ({
  ...(await importOriginal<TaskFolderClient>()),
  getTaskFolderStatus: mocks.status,
  commitTaskFolderMember: mocks.commit,
  pushTaskFolderMember: mocks.push
}))
vi.mock('@/runtime/source-control/git/runtime-git-sync-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  commitRuntimeGit: mocks.ordinaryCommit
}))
vi.mock('./repos/use-scm-status-refresh', () => ({
  useScmStatusRefresh: () => ({ refreshRepo: async () => {} })
}))
vi.mock('./repos/scm-owner-status-observers', () => ({
  ScmOwnerStatusObservers: () => null
}))
vi.mock('../panel/ProjectSecretsMissingBanner', () => ({
  ProjectSecretsMissingBanner: () => null
}))
vi.mock('./repositories/repositories-pane-spec', () => ({
  useRepositoriesPaneSpec: () => ({ id: 'repositories', title: 'Repositories', children: null })
}))
vi.mock('./views/scm-views-pane-spec', () => ({
  useScmViewsPaneSpec: () => ({ id: 'views', title: 'Commits', children: null })
}))
vi.mock('./changes/use-scm-changes-pane', () => ({
  useScmChangesPane: ({ repos }: { repos: readonly ScmRepo[] }) => ({
    title: 'Changes',
    children: repos.map((repo) => <MemberChanges key={repo.key} repo={repo} />)
  })
}))
vi.mock('./panes/scm-pane-stack', () => ({
  ScmPaneStack: ({ panes }: { panes: readonly { id: string; children: React.ReactNode }[] }) => (
    <div data-testid="scm-pane-stack">
      {panes.map((pane) => (
        <section key={pane.id}>{pane.children}</section>
      ))}
    </div>
  )
}))

import { useSourceControlCommitAction } from '../commit/use-commit-action'
import { getWorktreeOperationStore } from '../panel/worktree-operation-store'
import { runRepositoryRemoteAction } from './repositories/repository-remote-action'
import { useTaskFolderMemberReviewFor } from '../panel/task-folder-member-review-context'
import ScmPanel from './scm-panel'

const settledRef = { current: async (): Promise<void> => {} }

/** The Changes pane's data and writes for one row, through the real commit and push entry points. */
function MemberChanges({ repo }: { repo: ScmRepo }): React.JSX.Element {
  const branch = useAppStore((state) => state.gitStatusBranchByWorktree[repo.worktreeId])
  const entries = useAppStore((state) => state.gitStatusByWorktree[repo.worktreeId])
  const review = useTaskFolderMemberReviewFor(repo.worktreePath)
  const { handleCommit } = useSourceControlCommitAction({
    activeRepoTarget: repo.target,
    activeWorktree: repo.scope?.worktree ?? null,
    activeWorktreeId: repo.worktreeId,
    beginGitBranchCompareRequest: () => {},
    compareBaseRef: null,
    operationStore: getWorktreeOperationStore(repo.worktreeId, repo.executionHostId, undefined),
    refreshActiveGitStatusAfterMutation: async () => {},
    refreshBranchCompareRef: settledRef,
    refreshGitHistoryRef: settledRef,
    stagedCount: 1,
    unresolvedConflictCount: 0,
    updateCommitDraft: () => {},
    worktreePath: repo.worktreePath
  })
  return (
    <div data-testid="member-changes" data-path={repo.worktreePath}>
      <span data-testid="member-branch">{branch}</span>
      {entries?.map((entry) => (
        <span key={entry.path} data-testid="member-file">
          {entry.path}
        </span>
      ))}
      <button type="button" onClick={() => void handleCommit('update api')}>
        Commit
      </button>
      <button type="button" onClick={() => void runRepositoryRemoteAction(repo, 'push', review)}>
        Push
      </button>
    </div>
  )
}

const APP_ID = 'repo-app::/work/task/app'
const API_ID = 'repo-api::/work/task/api'

function gitRepo(id: string, path: string): Repo {
  return {
    id,
    path,
    displayName: id,
    badgeColor: '#000',
    addedAt: 1,
    kind: 'git',
    executionHostId: 'local'
  }
}

function member(name: string): TaskFolderMemberCheckout {
  return {
    memberId: name,
    displayName: name,
    kind: 'git',
    sourcePath: `/src/${name}`,
    checkoutPath: `/work/task/${name}`,
    relativePath: name
  }
}

const pushBranch = vi.fn<ReturnType<typeof useAppStore.getState>['pushBranch']>()

function showPanel(state: Partial<ReturnType<typeof useAppStore.getState>>): void {
  useAppStore.setState({
    activeView: 'terminal',
    rightSidebarOpen: true,
    rightSidebarTab: 'source-control',
    rightSidebarEffectiveTab: 'source-control',
    ...state
  })
}

function showGitAnchoredTask(taskFolderId: string): void {
  showPanel({
    repos: [gitRepo('repo-app', '/src/app'), gitRepo('repo-api', '/src/api')],
    worktreesByRepo: {
      'repo-app': [
        makeWorktree({
          id: APP_ID,
          repoId: 'repo-app',
          path: '/work/task/app',
          hostId: 'local',
          taskFolderId,
          taskFolderRoot: '/work/task',
          taskFolderMembers: [member('app'), member('api')]
        })
      ],
      'repo-api': [
        makeWorktree({ id: API_ID, repoId: 'repo-api', path: '/work/task/api', hostId: 'local' })
      ]
    },
    activeRepoId: 'repo-app',
    activeWorktreeId: APP_ID,
    activeWorkspaceKey: `worktree:${APP_ID}`,
    activeWorkspaceExecutionHostId: 'local',
    gitStatusBranchByWorktree: { [APP_ID]: 'feature-app', [API_ID]: 'feature-api' },
    gitStatusByWorktree: {
      [APP_ID]: [{ path: 'app.ts', status: 'modified', area: 'staged' }],
      [API_ID]: [{ path: 'api.ts', status: 'modified', area: 'staged' }]
    },
    pushBranch
  })
}

async function pick(name: string): Promise<void> {
  fireEvent.pointerDown(screen.getByRole('button', { name: /Select repository/ }), {
    button: 0,
    pointerType: 'mouse'
  })
  fireEvent.click(await screen.findByRole('menuitem', { name }))
  await waitFor(() =>
    expect(screen.getByTestId('member-changes').getAttribute('data-path')).toBe(
      `/work/task/${name}`
    )
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
  mocks.status.mockImplementation(async (_route, { workspaceRoot, memberRootPath = '' }) => ({
    workspaceRoot,
    repositories: [
      {
        rootPath: memberRootPath,
        relativePath: '',
        displayName: '',
        branch: 'feature',
        upstream: null,
        ahead: 0,
        behind: 0,
        changes: [],
        statusToken: `reviewed:${memberRootPath}`
      }
    ],
    totalChangedFiles: 0,
    scannedAt: 1
  }))
  mocks.commit.mockResolvedValue({ commitHash: 'c1', committedStagedOnly: true })
  mocks.push.mockResolvedValue({ branch: 'feature-api', remote: 'origin', compareUrl: null })
  pushBranch.mockImplementation(async (_id, _path, _publish, _connection, _target, options) => {
    await options?.reviewedPush?.()
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
})

describe('ScmPanel in a Task Folder', () => {
  it('shows the picked member alone in the panes, with its branch and files', async () => {
    showGitAnchoredTask('task-switch')
    render(<ScmPanel />)
    expect(screen.getByTestId('member-branch').textContent).toBe('feature-app')
    expect(screen.getByTestId('member-file').textContent).toBe('app.ts')

    await pick('api')

    expect(screen.getAllByTestId('member-changes')).toHaveLength(1)
    expect(screen.getByTestId('member-branch').textContent).toBe('feature-api')
    expect(screen.getByTestId('member-file').textContent).toBe('api.ts')
    expect(useScmViewStore.getState().repos.map((repo) => repo.worktreeId)).toEqual([API_ID])
  })

  it('keeps the picked member after the panel remounts', async () => {
    showGitAnchoredTask('task-remember')
    const view = render(<ScmPanel />)
    await pick('api')
    view.unmount()

    render(<ScmPanel />)
    expect(screen.getByRole('button', { name: 'Select repository, api' })).toBeTruthy()
    expect(screen.getByTestId('member-changes').getAttribute('data-path')).toBe('/work/task/api')
  })

  it('commits and pushes the picked member with its reviewed status', async () => {
    showGitAnchoredTask('task-write')
    render(<ScmPanel />)
    await pick('api')
    await waitFor(() =>
      expect(mocks.status).toHaveBeenCalledWith(
        expect.objectContaining({ worktreeId: APP_ID }),
        expect.objectContaining({ memberRootPath: '/work/task/api' }),
        false
      )
    )
    await act(async () => {})

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Push' })))
    expect(mocks.push).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: APP_ID }),
      '/work/task/api',
      'reviewed:/work/task/api',
      expect.any(Object)
    )

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Commit' })))
    expect(mocks.commit).toHaveBeenCalledWith(expect.objectContaining({ worktreeId: APP_ID }), {
      memberRootPath: '/work/task/api',
      message: 'update api',
      expectedStatus: 'reviewed:/work/task/api',
      stageAllIfIndexEmpty: false
    })
    expect(mocks.ordinaryCommit).not.toHaveBeenCalled()
  })

  it.each<[string, ExecutionHostId, string | null]>([
    ['this machine', 'local', null],
    ['a paired server', toRuntimeExecutionHostId('env-1'), 'env-1']
  ])(
    'opens Add Project for a member not in Orca, with its path on %s',
    async (_label, hostId, environmentId) => {
      const addRepoPath = vi.fn(async () => null)
      showPanel({
        repos: [{ ...gitRepo('repo-task', '/work/task'), kind: 'folder', executionHostId: hostId }],
        worktreesByRepo: {
          'repo-task': [
            makeWorktree({
              id: 'repo-task::/work/task',
              repoId: 'repo-task',
              path: '/work/task',
              hostId,
              taskFolderId: `task-add-${hostId}`,
              taskFolderRoot: '/work/task',
              taskFolderMembers: [member('api')]
            })
          ]
        },
        activeRepoId: 'repo-task',
        activeWorktreeId: 'repo-task::/work/task',
        activeWorkspaceKey: 'worktree:repo-task::/work/task',
        activeWorkspaceExecutionHostId: hostId,
        addRepoPath
      })
      render(<ScmPanel />)

      fireEvent.click(await screen.findByRole('button', { name: 'Add Project' }))

      expect(useAppStore.getState().activeModal).toBe('add-repo')
      expect(useAppStore.getState().modalData).toEqual({
        entryRequest: {
          id: expect.any(Number),
          kind: 'directory',
          path: '/src/api',
          hostId,
          runtimeEnvironmentId: environmentId
        }
      })
    }
  )
})
