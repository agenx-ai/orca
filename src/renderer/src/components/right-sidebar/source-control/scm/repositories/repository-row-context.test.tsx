// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Repo } from '../../../../../../../shared/repository/repo-types'
import type { ScmRepoStatusBarModel } from '@/components/status-bar/use-scm-repo-status-bar'
import type { ScmRepo, ScmRepoSummary } from '../repos/scm-repo-types'
import type { RepositoryRepoRow } from './repository-rows'

const mocks = vi.hoisted(() => {
  const remoteOperations: unknown[] = []
  const repos: Repo[] = []
  const statusView: { current: ScmRepoStatusBarModel['view'] } = { current: null }
  const state = {
    statusView,
    clipboard: vi.fn(async () => {}),
    revealInExplorer: vi.fn(),
    updateWorktreeLineage: vi.fn(),
    unnestWorktrees: vi.fn(
      async (_worktrees: readonly { id: string }[], _updateWorktreeLineage: unknown) => {}
    ),
    toast: {
      success: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
      info: vi.fn()
    },
    storeState: {
      remoteOperations,
      revealInExplorer: vi.fn(),
      updateWorktreeLineage: vi.fn(),
      agentStatusByPaneKey: {
        projection: {
          summary: () => ({ hasLiveWorking: false })
        }
      },
      repos,
      worktreesByRepo: {},
      folderWorkspaces: [],
      projectGroups: []
    }
  }
  return state
})

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  getIntlLocale: () => 'en-US',
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback,
  useIntlLocale: () => 'en-US'
}))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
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
vi.mock('@/store', () => {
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
vi.mock('../../../../sidebar/workspace-actions/parenting/worktree-unnest', () => ({
  unnestWorktrees: mocks.unnestWorktrees
}))
vi.mock('../../folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))
vi.mock('../repos/use-scm-repo-reachable', () => ({
  useScmRepoReachable: () => true
}))
vi.mock('../repos/use-scm-repo-summary', () => ({
  useScmRepoSummary: (): ScmRepoSummary => ({
    branch: 'main',
    detached: false,
    head: 'head-1',
    ahead: 0,
    behind: 0,
    hasUpstream: true,
    changeCount: 0,
    stagedCount: 0,
    workingTreeCount: 0,
    conflictCount: 0,
    operation: 'unknown',
    readError: null,
    huge: false,
    statusKnown: true
  })
}))
vi.mock('../changes/use-scm-repo-copy-status', () => ({
  useScmRepoCopyStatus: () => null
}))
vi.mock('@/components/status-bar/use-scm-repo-status-bar', () => ({
  useScmRepoStatusBar: () => ({
    view: mocks.statusView.current,
    reachable: true,
    repoId: 'repo-a',
    canWrite: true,
    busyKind: null,
    runSync: () => {},
    onBranchLanded: () => {}
  })
}))
vi.mock('../../branches/WorkspaceBranchPicker', async () => {
  const React = await import('react')
  const { createPortal } = await import('react-dom')
  return {
    WorkspaceBranchPicker: ({ trigger }: { trigger: React.ReactElement }) =>
      React.createElement(
        React.Fragment,
        null,
        trigger,
        createPortal(
          React.createElement(
            'div',
            { 'data-testid': 'branch-picker-portal' },
            'Branch picker content'
          ),
          document.body
        )
      )
  }
})
vi.mock('./use-latest-stash', () => ({
  useLatestStash: () => null
}))
vi.mock('./repository-worktrees-menu', () => ({
  RepositoryWorktreesMenu: () => null
}))
vi.mock('./repository-ref-menu-items', () => ({
  BranchPickItems: () => null,
  RemotePickItems: () => null,
  StashPickItems: () => null,
  TagPickItems: () => null
}))

import { RepositoryRow } from './repository-row'

const FOLDER_REPO: Repo = {
  id: 'folder-project-repo',
  path: '/work/folder',
  displayName: 'folder',
  badgeColor: '#000',
  addedAt: 1,
  kind: 'folder',
  executionHostId: 'local'
}
const FOLDER_WORKTREE = makeWorktree({
  id: 'folder:root',
  repoId: FOLDER_REPO.id,
  path: '/work/folder',
  hostId: 'local'
})

function nestedRepo(): ScmRepo {
  return {
    key: 'local::nested:app',
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: 'nested:folder:root:app',
    worktreePath: '/work/folder/app',
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name: 'app',
    pathLabel: 'app',
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: { relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' },
    initialBranch: 'main'
  }
}

function ownerRepo(id: string, name: string): ScmRepo {
  const worktree = makeWorktree({
    id,
    repoId: `repo-${id}`,
    path: `/work/group/${name}`,
    hostId: 'local'
  })
  const repoRecord: Repo = {
    id: `repo-${id}`,
    path: worktree.path,
    displayName: name,
    badgeColor: '#000',
    addedAt: 1,
    kind: 'git',
    executionHostId: 'local'
  }
  return {
    key: `local::owner:${id}`,
    origin: 'owner',
    kind: 'worktree',
    scope: {
      worktreeId: id,
      repoId: repoRecord.id,
      executionHostId: 'local',
      worktree,
      attachedAt: 1,
      repo: repoRecord,
      placementWorkspaceId: 'folder:group-ws'
    },
    worktreeId: id,
    worktreePath: worktree.path,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name,
    pathLabel: worktree.path,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: null,
    initialBranch: 'main'
  }
}

const NOOP = (): void => {}
const NOOP_ASYNC = async (): Promise<void> => {}

function renderRow(repo: ScmRepo): void {
  const row: RepositoryRepoRow = {
    kind: 'repo',
    key: repo.key,
    repo,
    depth: 0,
    expandable: false,
    expanded: true,
    description: null
  }
  render(
    <TooltipProvider>
      <RepositoryRow
        row={row}
        index={0}
        selected={false}
        active={false}
        tabbable
        showSelectedIcon={false}
        folder={{
          folderPath: '/work/folder',
          folderWorktree: FOLDER_WORKTREE,
          folderRepo: FOLDER_REPO,
          target: { kind: 'local' },
          executionHostId: 'local',
          directSsh: false
        }}
        refreshRepo={NOOP_ASYNC}
        onRescan={NOOP}
        submoduleTasks={{
          entries: {},
          copy: {
            action: () => '',
            failed: '',
            done: '',
            cancelled: '',
            stop: '',
            actions: ''
          },
          run: NOOP,
          cancel: NOOP
        }}
        onSelect={NOOP}
        onToggleExpanded={NOOP}
        onFocusIndex={NOOP}
      />
    </TooltipProvider>
  )
}

beforeEach(() => {
  mocks.statusView.current = null
  vi.stubGlobal('api', { ui: { writeClipboardText: mocks.clipboard } })
  mocks.clipboard.mockClear()
  mocks.revealInExplorer.mockClear()
  mocks.updateWorktreeLineage.mockClear()
  mocks.unnestWorktrees.mockClear()
  mocks.storeState.revealInExplorer = mocks.revealInExplorer
  mocks.storeState.updateWorktreeLineage = mocks.updateWorktreeLineage
  Object.values(mocks.toast).forEach((spy) => spy.mockClear())
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Repositories row right-click menu', () => {
  it('opens the same actions on right-click, copies the absolute path and reveals a nested repo in its folder', async () => {
    const repo = nestedRepo()
    renderRow(repo)

    fireEvent.contextMenu(screen.getByTestId('folder-repo-row'))
    expect(await screen.findByRole('menuitem', { name: 'Copy Path' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Reveal in Explorer' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Exclude Repository' })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy Path' }))
    await waitFor(() => expect(mocks.clipboard).toHaveBeenCalledWith('/work/folder/app'))
    expect(mocks.toast.success).toHaveBeenCalledWith('Repository path copied.')

    fireEvent.contextMenu(screen.getByTestId('folder-repo-row'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Reveal in Explorer' }))
    expect(mocks.revealInExplorer).toHaveBeenCalledWith('folder:root', '/work/folder/app')

    fireEvent.pointerDown(screen.getByTestId('folder-repo-actions'), {
      button: 0,
      pointerType: 'mouse'
    })
    fireEvent.click(screen.getByTestId('folder-repo-actions'))
    expect(await screen.findByRole('menuitem', { name: 'Copy Path' })).toBeTruthy()
  })

  it('ignores context menus from portaled branch picker content while the row still opens its menu', async () => {
    mocks.statusView.current = {
      branch: 'feature',
      markers: '',
      detached: false,
      operation: 'unknown',
      rebasing: false,
      sync: {
        action: 'sync',
        ahead: 0,
        behind: 0,
        upstreamName: 'origin/feature',
        counts: '',
        blockedReason: null
      }
    }
    renderRow(nestedRepo())

    fireEvent.click(screen.getByTestId('scm-repo-branch'))
    const portal = await screen.findByTestId('branch-picker-portal')
    fireEvent.contextMenu(portal, { clientX: 10, clientY: 10 })
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.contextMenu(screen.getByTestId('folder-repo-row'), { clientX: 10, clientY: 10 })
    expect(await screen.findByRole('menuitem', { name: 'Copy Path' })).toBeTruthy()
  })

  it('removes only the chosen project-group member from its parent', async () => {
    const first = ownerRepo('member-a', 'alpha')
    const second = ownerRepo('member-b', 'beta')
    renderRow(first)
    renderRow(second)

    const rows = screen.getAllByTestId('folder-repo-row')
    const rowFor = (path: string) => {
      const row = rows.find((element) => element.getAttribute('title') === path)
      if (!row) {
        throw new Error(`Missing row ${path}`)
      }
      return row
    }

    fireEvent.contextMenu(rowFor('/work/group/alpha'))
    expect(screen.queryByRole('menuitem', { name: 'Reveal in Explorer' })).toBeNull()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove from Parent' }))
    expect(mocks.unnestWorktrees).toHaveBeenCalledTimes(1)
    expect(mocks.unnestWorktrees).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'member-a' })],
      mocks.updateWorktreeLineage
    )
    expect(mocks.updateWorktreeLineage).not.toHaveBeenCalled()
    expect(
      mocks.unnestWorktrees.mock.calls[0]?.[0]?.map((entry: { id: string }) => entry.id)
    ).toEqual(['member-a'])

    fireEvent.contextMenu(rowFor('/work/group/beta'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove from Parent' }))
    expect(mocks.unnestWorktrees).toHaveBeenCalledTimes(2)
    expect(mocks.unnestWorktrees).toHaveBeenLastCalledWith(
      [expect.objectContaining({ id: 'member-b' })],
      mocks.updateWorktreeLineage
    )
  })
})
