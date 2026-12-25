// @vitest-environment happy-dom
import { useCallback, useMemo, useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Repo } from '../../../../../../../shared/repository/repo-types'
import type { ScmRepo } from '../repos/scm-repo-types'
import { ScmChangesPaneContext, type ScmChangesPaneState } from './scm-changes-context'
import { ScmChangesRepoNode } from './scm-changes-repo-node'
import { ScmChangesScopeSubMenu, type ScmChangesScopeMenuData } from './scm-changes-scope-menu'

const mocks = vi.hoisted(() => ({
  openGitGraph: vi.fn(async () => {}),
  models: new Map<string, Record<string, unknown>>()
}))

vi.mock('@/i18n/use-translate', () => {
  const translate = (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name] ?? ''))
  return { useTranslate: () => translate, useIntlLocale: () => 'en-US' }
})
vi.mock('@/lib/source-control/graph/git-graph-tab', () => ({
  openGitGraph: mocks.openGitGraph
}))
vi.mock('@/components/right-sidebar/source-control/panel/panel-ready', () => ({
  SourceControlPanelBody: () => null
}))
vi.mock('@/components/right-sidebar/source-control/panel/use-panel-model', () => ({
  useSourceControlPanelModel: () => ({})
}))
vi.mock('@/components/right-sidebar/source-control/panel/section-viewport-presence', () => ({
  useSectionOnScreen: () => [() => {}, true]
}))
vi.mock('@/components/status-bar/use-scm-repo-status-bar', () => ({
  useScmRepoStatusBar: () => ({
    view: null,
    reachable: true,
    repoId: null,
    canWrite: true,
    busyKind: null,
    runSync: () => {},
    onBranchLanded: () => {}
  })
}))
vi.mock('@/components/right-sidebar/source-control/sync/git-graph-open-button', () => ({
  useGitGraphSupport: () => ({ support: true })
}))
vi.mock('@/components/right-sidebar/source-control/scm/repos/use-scm-repo-reachable', () => ({
  useScmRepoReachable: () => true
}))
vi.mock('./use-scm-changes-model', () => ({
  useScmChangesModel: (_base: unknown, repo: ScmRepo) => mocks.models.get(repo.key)
}))

const PAGE = {
  items: [
    {
      id: 'abcdef1'.padEnd(40, '0'),
      displayId: 'abcdef1',
      parentIds: [],
      subject: 'Branch commit',
      message: 'Branch commit',
      author: 'Dev',
      timestamp: 1_763_000_000_000
    }
  ],
  currentRef: { id: 'refs/heads/feature', name: 'feature', revision: 'head-1' },
  branch: {
    baseRef: { id: 'refs/remotes/origin/main', name: 'origin/main', revision: 'base-1' },
    ahead: 1,
    behind: 0,
    unpushed: 1
  },
  hasIncomingChanges: false,
  hasOutgoingChanges: false,
  hasMore: false,
  limit: 50
}

function makeRepo(): ScmRepo {
  const worktreeId = 'nested:folder-wt:app'
  const executionHostId = 'runtime:env-1'
  const repoRecord: Repo = {
    id: 'repo-app',
    path: '/work/folder/app',
    displayName: 'app',
    badgeColor: '#000',
    addedAt: 1,
    kind: 'git',
    executionHostId
  }
  const worktree = makeWorktree({
    id: worktreeId,
    repoId: repoRecord.id,
    path: repoRecord.path,
    hostId: executionHostId
  })
  return {
    key: `${executionHostId}::nested:app`,
    origin: 'nested',
    kind: 'repository',
    scope: {
      worktreeId,
      repoId: repoRecord.id,
      executionHostId,
      worktree,
      attachedAt: 1,
      repo: repoRecord,
      placementWorkspaceId: 'folder:ws-1'
    },
    worktreeId,
    worktreePath: repoRecord.path,
    executionHostId,
    connectionId: null,
    target: { kind: 'local' },
    name: 'app',
    pathLabel: 'app',
    hostLabel: 'PVE 104',
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: { relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' },
    initialBranch: 'main'
  }
}

function registerModel(repo: ScmRepo) {
  const setBaseRefDialogOpen = vi.fn()
  const model = {
    conflictOperation: 'unknown',
    activeRepo: {
      id: repo.worktreeId,
      path: repo.worktreePath,
      displayName: repo.name,
      badgeColor: '#000',
      addedAt: 1
    },
    activeWorktree: makeWorktree({
      id: repo.worktreeId,
      repoId: repo.worktreeId,
      path: repo.worktreePath
    }),
    activeWorktreeId: repo.worktreeId,
    activeRepoTarget: repo.target,
    worktreePath: repo.worktreePath,
    isFolder: false,
    changeScope: { kind: 'all' },
    changeScopeMenuOpen: false,
    branchSummary: {
      baseRef: 'origin/main',
      baseOid: 'base-1',
      compareRef: 'feature',
      headOid: 'head-1',
      mergeBase: 'base-1',
      changedFiles: 1,
      status: 'ready',
      commitsAhead: 1
    },
    branchEntries: [],
    entries: [],
    compareBaseRef: null,
    gitHistoryContextKey: repo.key,
    gitHistoryState: { status: 'ready', result: PAGE },
    refreshGitHistory: vi.fn(async () => {}),
    refreshBranchCompare: vi.fn(async () => {}),
    setChangeScope: vi.fn(),
    setChangeScopeMenuOpen: vi.fn(),
    setBaseRefDialogOpen,
    gitIdentityDisplay: null,
    branchLineTotal: null,
    primaryAction: { kind: 'commit', disabled: false, title: 'Commit' },
    isRemoteOperationActive: false,
    diffCommentCount: 0,
    setDiffCommentsExpanded: vi.fn(),
    handleActionInvoke: vi.fn(),
    handlePrimaryClick: vi.fn(),
    operationStore: { getState: () => ({ draft: '' }) }
  }
  mocks.models.set(repo.key, model)
  return { model, setBaseRefDialogOpen }
}

function Harness({ repo }: { repo: ScmRepo }): React.JSX.Element {
  const [scopeMenu, setScopeMenu] = useState<ScmChangesScopeMenuData | null>(null)
  const publishScopeMenu = useCallback(
    (_repoKey: string, data: ScmChangesScopeMenuData | null) => setScopeMenu(data),
    []
  )
  const paneState = useMemo<ScmChangesPaneState>(
    () => ({
      filterQuery: '',
      setFilterQuery: () => {},
      scroller: null,
      titleSlot: null,
      publishMenu: null,
      scopeMenu,
      publishScopeMenu
    }),
    [scopeMenu, publishScopeMenu]
  )
  return (
    <ScmChangesPaneContext.Provider value={paneState}>
      {scopeMenu ? (
        <DropdownMenu open>
          <DropdownMenuTrigger asChild>
            <button type="button">open scope</button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <ScmChangesScopeSubMenu data={scopeMenu} />
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <ScmChangesRepoNode
        repo={repo}
        single
        persistKey={null}
        scopeMenuOpen={false}
        onRefresh={() => {}}
      />
    </ScmChangesPaneContext.Provider>
  )
}

async function openScopeSubmenu(): Promise<HTMLElement> {
  const trigger = await screen.findByTestId('scm-changes-scope-trigger')
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'ArrowRight' })
  return vi.waitFor(() => {
    const element = document.querySelector('[data-slot="dropdown-menu-sub-content"]')
    if (!(element instanceof HTMLElement)) {
      throw new Error('Scope submenu did not open')
    }
    return element
  })
}

beforeEach(() => {
  mocks.openGitGraph.mockClear()
  mocks.models.clear()
})

afterEach(cleanup)

describe('Changes Scope menu actions for a repository', () => {
  it('opens Git Graph on the menu repository host and placement workspace and opens its base picker', async () => {
    const repo = makeRepo()
    const { setBaseRefDialogOpen } = registerModel(repo)
    render(<Harness repo={repo} />)

    await openScopeSubmenu()
    fireEvent.click(screen.getByRole('menuitem', { name: /Older history in Git Graph/ }))
    expect(mocks.openGitGraph).toHaveBeenCalledWith(
      repo.worktreeId,
      undefined,
      'folder:ws-1',
      repo.executionHostId
    )

    const reopened = await openScopeSubmenu()
    expect(reopened.textContent).toContain('Compare to origin/main')
    fireEvent.click(within(reopened).getByRole('menuitem', { name: /Compare to origin\/main/ }))
    expect(setBaseRefDialogOpen).toHaveBeenCalledWith(true)
  })
})
