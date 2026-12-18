// @vitest-environment happy-dom

import { useMemo, useState } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { selectScmScopeKey, useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Translate } from '@/i18n/use-translate'
import type { GitStatusEntry } from '../../../../../../../shared/git/status/git-status-types'
import { resolveSourceControlGroupOrder } from '../../../../../../../shared/source-control/listing/source-control-section-order'
import { getDefaultSettings } from '../../../../../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../../../../../shared/settings/global-settings-types'
import type { ScmRepo } from '../repos/scm-repo-types'
import { useSourceControlFileProjection } from '../../listing/use-file-projection'
import { normalizeSourceControlViewMode } from '../../commit/commit-drafts'
import { useScmChangesPaneState } from './scm-changes-context'

const translateMock: Translate = (_key, fallback, params) => {
  if (!params) {
    return fallback
  }
  return Object.entries(params).reduce(
    (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
    fallback
  )
}

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => translateMock,
  useIntlLocale: () => 'en-US',
  getIntlLocale: () => 'en-US'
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
  useGitGraphSupport: () => ({ support: false })
}))

vi.mock('@/components/right-sidebar/source-control/scm/repos/use-scm-repo-reachable', () => ({
  useScmRepoReachable: () => true
}))

vi.mock('@/components/right-sidebar/source-control/panel/use-panel-model', () => ({
  useSourceControlPanelModel: () => ({})
}))

vi.mock('@/components/right-sidebar/source-control/panel/panel-dialogs', () => ({
  SourceControlPanelDialogs: () => null
}))

vi.mock('@/components/right-sidebar/source-control/panel/commit-surface', () => ({
  SourceControlCommitSurface: () => null
}))

vi.mock('@/components/right-sidebar/source-control/folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))

vi.mock('@/runtime/source-control/git/git-commit-actions-capability', () => ({
  useGitCommitActionsSupport: () => ({ supported: true })
}))

const NOOP = (): void => {}
const NOOP_ASYNC = async (): Promise<void> => {}
const EMPTY_STRING_SET = new Set<string>()
const EMPTY_SUBMODULE_STATUS = {}
const EMPTY_ENTRIES: GitStatusEntry[] = []
const TREE_SETTINGS: GlobalSettings = {
  ...getDefaultSettings('/home/test'),
  sourceControlViewMode: 'list'
}

const entriesByWorktree = new Map<string, GitStatusEntry[]>()

function useMockModel(repo: ScmRepo) {
  const viewMode = useAppStore((state) =>
    normalizeSourceControlViewMode(state.settings?.sourceControlViewMode)
  )
  const groupOrder = useAppStore((state) =>
    resolveSourceControlGroupOrder(state.settings?.sourceControlGroupOrder)
  )
  const pane = useScmChangesPaneState()
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set<string>())
  const [collapsedTreeDirs, setCollapsedTreeDirs] = useState<Set<string>>(() => new Set<string>())
  const entries = entriesByWorktree.get(repo.worktreeId) ?? EMPTY_ENTRIES
  const filterQuery = pane?.filterQuery ?? ''
  const scroller = pane?.scroller ?? null
  const projection = useSourceControlFileProjection({
    entries,
    branchEntries: [],
    changeScopeKind: 'uncommitted',
    filterQuery,
    sourceControlGroupOrder: groupOrder,
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    isFolder: false,
    collapsedTreeDirs,
    expandedSubmoduleKeys: EMPTY_STRING_SET,
    submoduleStatusByKey: EMPTY_SUBMODULE_STATUS,
    sourceControlViewMode: viewMode,
    collapsedSections
  })
  const {
    displaySections,
    fileFilterState,
    filteredBranchEntries,
    normalizedFilter,
    unfilteredDisplaySectionsById,
    visibleBranchTreeRows,
    visibleListRowsBySection,
    visibleTreeRowsBySection
  } = projection
  // The repo node publishes identity-compared scope menu data; keep the model stable like the real hook.
  return useMemo(() => {
    const activeRepo = {
      id: repo.worktreeId,
      path: repo.worktreePath,
      displayName: repo.name,
      badgeColor: '#000',
      addedAt: 1
    }
    const activeWorktree = makeWorktree({
      id: repo.worktreeId,
      repoId: repo.worktreeId,
      path: repo.worktreePath
    })
    return {
      activeConnectionId: repo.connectionId,
      activeGitStatusHead: 'abc1234',
      activeOpenRowKeys: EMPTY_STRING_SET,
      activeRepo,
      activeRepoTarget: repo.target,
      activeWorktree,
      activeWorktreeId: repo.worktreeId,
      branchEntries: [],
      branchLineTotal: null,
      branchSummary: null,
      bulkStagePaths: [],
      bulkUnstagePaths: [],
      changeScope: { kind: 'uncommitted' as const },
      changeScopeMenuOpen: false,
      clearSelection: NOOP,
      collapsedSections,
      collapsedTreeDirs,
      commitScopeFiles: null,
      compareBaseRef: null,
      conflictOperation: 'unknown' as const,
      continueAction: null,
      diffCommentCount: 0,
      displaySections,
      entries,
      expandedSubmoduleKeys: EMPTY_STRING_SET,
      fileFilterState,
      fileListScrollElement: scroller,
      filterExpanded: false,
      filterQuery,
      filteredBranchEntries,
      getDiffCommentCount: () => 0,
      gitHistoryContextKey: repo.key,
      gitHistoryState: { status: 'idle' as const, items: [], hasMore: false },
      gitIdentityDisplay: null,
      handleActionInvoke: NOOP,
      handleBulkStage: NOOP_ASYNC,
      handleBulkUnstage: NOOP_ASYNC,
      handleContextMenu: NOOP,
      handleCreatePrHeaderClick: NOOP,
      handleOpenDiff: NOOP,
      handleOpenFile: NOOP,
      handlePrimaryClick: NOOP,
      handleRelinkSuppressedGitHubPR: NOOP,
      handleResolveConflict: NOOP_ASYNC,
      handleResolveConflictsWithAI: NOOP_ASYNC,
      handleSelect: NOOP,
      handleSourceControlKeyDown: NOOP,
      handleStage: NOOP_ASYNC,
      handleStageAllPaths: NOOP_ASYNC,
      handleStageSectionPaths: NOOP_ASYNC,
      handleStageWorktreeChanges: NOOP_ASYNC,
      handleUnstage: NOOP_ASYNC,
      handleUnstagePaths: NOOP_ASYNC,
      hasUncommittedEntries: entries.length > 0,
      hostedReview: null,
      isCheckingRecoveryAdmission: false,
      isExecutingBulk: false,
      isFolder: false,
      isRemoteOperationActive: false,
      isResolvingConflictsWithAI: false,
      normalizedFilter,
      openAllDiffs: NOOP,
      openBranchAllDiffs: NOOP,
      openCommitFile: NOOP,
      openCommittedDiff: NOOP,
      openConflictReview: NOOP,
      openHistoryCommitDiff: NOOP,
      openHostedReviewInChecks: NOOP,
      operationStore: { getState: () => ({ draft: '' }) },
      primaryAction: { kind: 'commit' as const, disabled: false, title: 'Commit' },
      refreshActiveGitStatus: NOOP_ASYNC,
      refreshActiveGitStatusAfterMutation: NOOP_ASYNC,
      refreshBranchCompare: NOOP_ASYNC,
      refreshGitHistory: NOOP_ASYNC,
      repositoryHuge: undefined,
      requestDiscardAllInArea: NOOP,
      requestDiscardEntry: NOOP,
      requestDiscardPaths: NOOP,
      retryCommitScopeFiles: NOOP,
      revealInExplorer: NOOP,
      selectedEntries: [],
      selectedKeySet: EMPTY_STRING_SET,
      selectedKeys: EMPTY_STRING_SET,
      sequencerRecovery: null,
      setBaseRefDialogOpen: NOOP,
      setChangeScope: NOOP,
      setChangeScopeMenuOpen: NOOP,
      setDiffCommentsExpanded: NOOP,
      setSourceControlRoot: NOOP,
      sourceControlAiActionsVisible: false,
      sourceControlViewMode: viewMode,
      stageEntries: NOOP_ASYNC,
      statusReadError: undefined,
      suppressedGitHubPRState: null,
      toggleSection: (id: string) => {
        setCollapsedSections((current) => {
          const next = new Set(current)
          if (next.has(id)) {
            next.delete(id)
          } else {
            next.add(id)
          }
          return next
        })
      },
      toggleSubmodule: NOOP,
      toggleTreeDir: (key: string) => {
        setCollapsedTreeDirs((current) => {
          const next = new Set(current)
          if (next.has(key)) {
            next.delete(key)
          } else {
            next.add(key)
          }
          return next
        })
      },
      unfilteredDisplaySectionsById,
      unresolvedConflictReviewEntries: [],
      unresolvedConflicts: [],
      unstageEntries: NOOP_ASYNC,
      visibleBranchTreeRows,
      visibleCreatePrHeaderAction: false,
      visibleListRowsBySection,
      visibleTreeRowsBySection,
      worktreePath: repo.worktreePath
    }
  }, [
    collapsedSections,
    collapsedTreeDirs,
    displaySections,
    entries,
    fileFilterState,
    filterQuery,
    filteredBranchEntries,
    normalizedFilter,
    repo,
    scroller,
    setCollapsedSections,
    setCollapsedTreeDirs,
    unfilteredDisplaySectionsById,
    viewMode,
    visibleBranchTreeRows,
    visibleListRowsBySection,
    visibleTreeRowsBySection
  ])
}

vi.mock('@/components/right-sidebar/source-control/scm/changes/use-scm-changes-model', () => ({
  useScmChangesModel: (_base: unknown, repo: ScmRepo) => useMockModel(repo)
}))

import { useScmChangesPane } from './use-scm-changes-pane'

let repoSequence = 0

function makeRepo(name: string): ScmRepo {
  repoSequence += 1
  const suffix = repoSequence
  return {
    key: `local::nested:${name}-${suffix}`,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: `wt-${name}-${suffix}`,
    worktreePath: `/workspace/${name}-${suffix}`,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name,
    pathLabel: name,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: { relativePath: name, displayName: name, depth: 1, branch: 'main' },
    initialBranch: 'main'
  }
}

function makeSettings(viewMode: 'list' | 'tree'): GlobalSettings {
  return { ...TREE_SETTINGS, sourceControlViewMode: viewMode }
}

type PaneHarnessProps = {
  repos: readonly ScmRepo[]
  refreshRepo: (key: string) => Promise<void>
  showChildren?: boolean
  showMenu?: boolean
  showActions?: boolean
}

function PaneHarness({
  repos,
  refreshRepo,
  showChildren = true,
  showMenu = true,
  showActions = true
}: PaneHarnessProps) {
  const pane = useScmChangesPane({ repos, refreshRepo, layoutKey: 'scm-changes-pane-test' })
  return (
    <div>
      {showActions ? <div data-testid="pane-actions">{pane.actions}</div> : null}
      {pane.persistentActions ? (
        <div data-testid="pane-persistent-actions">{pane.persistentActions}</div>
      ) : null}
      {showMenu ? (
        <DropdownMenu open>
          <DropdownMenuTrigger asChild>
            <button type="button">Open Changes menu</button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>{pane.menu}</DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {showChildren ? pane.children : null}
    </div>
  )
}

function renderPane(props: PaneHarnessProps) {
  return render(
    <TooltipProvider>
      <PaneHarness {...props} />
    </TooltipProvider>
  )
}

const ORIGINAL_ACTIVE_WORKSPACE_KEY = useAppStore.getState().activeWorkspaceKey
const ORIGINAL_ACTIVE_WORKTREE_ID = useAppStore.getState().activeWorktreeId
const ORIGINAL_SETTINGS = useAppStore.getState().settings
const ORIGINAL_UPDATE_SETTINGS = useAppStore.getState().updateSettings

function setupLiveSelection(repos: readonly ScmRepo[], selectedKeys: string[], activeKey: string) {
  const worktreeId = activeKey
  useAppStore.setState({
    activeWorkspaceKey: `worktree:${worktreeId}`,
    activeWorktreeId: worktreeId,
    settings: makeSettings('list')
  })
  const scopeKey = selectScmScopeKey(useAppStore.getState())
  if (scopeKey === null) {
    throw new Error('Expected a live SCM scope for the test selection')
  }
  useScmViewStore.getState().publishRepos({ key: scopeKey, persistKey: null }, repos)
  for (const key of selectedKeys) {
    useScmViewStore.getState().selectRepo(key, key === selectedKeys[0] ? 'single' : 'toggle')
  }
  if (activeKey !== selectedKeys.at(-1)) {
    useScmViewStore.getState().focusRepo(activeKey)
  }
}

beforeEach(() => {
  entriesByWorktree.clear()
  window.localStorage.clear()
  useAppStore.setState({
    settings: makeSettings('list'),
    updateSettings: async (updates: Partial<GlobalSettings>) => {
      useAppStore.setState((state) => ({
        settings: state.settings ? { ...state.settings, ...updates } : state.settings
      }))
    }
  })
  useScmViewStore.setState({
    scopeKey: null,
    persistKey: null,
    repos: [],
    requestedSelection: [],
    requestedActive: null,
    anchorKey: null
  })
})

afterEach(() => {
  cleanup()
  entriesByWorktree.clear()
  window.localStorage.clear()
  useAppStore.setState({
    activeWorkspaceKey: ORIGINAL_ACTIVE_WORKSPACE_KEY,
    activeWorktreeId: ORIGINAL_ACTIVE_WORKTREE_ID,
    settings: ORIGINAL_SETTINGS,
    updateSettings: ORIGINAL_UPDATE_SETTINGS
  })
  useScmViewStore.setState({
    scopeKey: null,
    persistKey: null,
    repos: [],
    requestedSelection: [],
    requestedActive: null,
    anchorKey: null
  })
})

function entryForPath(path: string): HTMLElement {
  const entry = screen
    .getAllByTestId('source-control-entry')
    .find((element) => element.getAttribute('data-source-control-path') === path)
  if (!(entry instanceof HTMLElement)) {
    throw new Error(`Missing rendered file entry for ${path}`)
  }
  return entry
}

describe('Changes pane header and more menu', () => {
  it('shows staged changes before working tree changes when a mixed repo first opens', async () => {
    const repo = makeRepo('mixed')
    entriesByWorktree.set(repo.worktreeId, [
      { path: 'src/changed.ts', status: 'modified', area: 'unstaged' },
      { path: 'src/staged.ts', status: 'modified', area: 'staged' }
    ])
    setupLiveSelection([repo], [repo.key], repo.key)

    renderPane({ repos: [repo], refreshRepo: vi.fn(async () => {}), showMenu: false })

    await vi.waitFor(() => {
      expect(screen.getAllByTestId('source-control-entry')).toHaveLength(2)
    })
    expect(
      screen
        .getAllByTestId('source-control-entry')
        .map((element) => element.getAttribute('data-source-control-path'))
    ).toEqual(['src/staged.ts', 'src/changed.ts'])
  })

  it('refreshes only the selected repositories when the Changes title Refresh is clicked', () => {
    const selectedRepo = makeRepo('selected')
    const otherRepo = makeRepo('other')
    entriesByWorktree.set(selectedRepo.worktreeId, [
      { path: 'src/a.ts', status: 'modified', area: 'unstaged' }
    ])
    entriesByWorktree.set(otherRepo.worktreeId, [
      { path: 'src/b.ts', status: 'modified', area: 'unstaged' }
    ])
    const refreshRepo = vi.fn(async () => {})
    setupLiveSelection([selectedRepo, otherRepo], [selectedRepo.key], selectedRepo.key)

    renderPane({
      repos: [selectedRepo, otherRepo],
      refreshRepo,
      showChildren: false,
      showMenu: false
    })

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(refreshRepo).toHaveBeenCalledTimes(1)
    expect(refreshRepo).toHaveBeenCalledWith(selectedRepo.key)
    expect(refreshRepo).not.toHaveBeenCalledWith(otherRepo.key)

    act(() => {
      useScmViewStore.getState().selectRepo(otherRepo.key, 'toggle')
    })
    refreshRepo.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(refreshRepo).toHaveBeenCalledTimes(2)
    expect(refreshRepo).toHaveBeenCalledWith(selectedRepo.key)
    expect(refreshRepo).toHaveBeenCalledWith(otherRepo.key)
  })

  it('switches the real Changes file list to a directory tree from the more menu and back', async () => {
    const repo = makeRepo('files')
    entriesByWorktree.set(repo.worktreeId, [
      { path: 'src/components/button.tsx', status: 'modified', area: 'staged' },
      { path: 'src/index.ts', status: 'modified', area: 'staged' },
      { path: 'src/components/card.tsx', status: 'modified', area: 'unstaged' },
      { path: 'src/theme.css', status: 'modified', area: 'unstaged' }
    ])
    const refreshRepo = vi.fn(async () => {})
    setupLiveSelection([repo], [repo.key], repo.key)

    const view = renderPane({ repos: [repo], refreshRepo, showMenu: false })

    await vi.waitFor(() => {
      expect(screen.getAllByTestId('source-control-entry')).toHaveLength(4)
    })
    expect(screen.getByText('Staged Changes')).toBeTruthy()
    expect(screen.getByText('Changes')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'src' })).toBeNull()
    view.rerender(
      <TooltipProvider>
        <PaneHarness repos={[repo]} refreshRepo={refreshRepo} />
      </TooltipProvider>
    )
    fireEvent.click(screen.getByRole('menuitem', { name: 'View as tree' }))
    view.rerender(
      <TooltipProvider>
        <PaneHarness repos={[repo]} refreshRepo={refreshRepo} showMenu={false} />
      </TooltipProvider>
    )

    await vi.waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'src' })).toHaveLength(2)
      expect(screen.getAllByRole('button', { name: 'components' })).toHaveLength(2)
    })
    expect(screen.getAllByTestId('source-control-entry')).toHaveLength(4)
    for (const directory of screen.getAllByRole('button', { name: 'src' })) {
      expect(directory.getAttribute('aria-expanded')).toBe('true')
    }
    const nestedPadding = entryForPath('src/components/button.tsx').style.paddingLeft
    const rootPadding = entryForPath('src/theme.css').style.paddingLeft
    expect(Number.parseInt(nestedPadding, 10)).toBeGreaterThan(Number.parseInt(rootPadding, 10))
    expect(useAppStore.getState().settings?.sourceControlViewMode).toBe('tree')

    view.rerender(
      <TooltipProvider>
        <PaneHarness repos={[repo]} refreshRepo={refreshRepo} />
      </TooltipProvider>
    )
    fireEvent.click(screen.getByRole('menuitem', { name: 'View as list' }))
    view.rerender(
      <TooltipProvider>
        <PaneHarness repos={[repo]} refreshRepo={refreshRepo} showMenu={false} />
      </TooltipProvider>
    )

    await vi.waitFor(() => {
      expect(screen.queryByRole('button', { name: 'src' })).toBeNull()
    })
    expect(screen.getAllByTestId('source-control-entry')).toHaveLength(4)
    expect(entryForPath('src/components/button.tsx').style.paddingLeft).toBe(
      entryForPath('src/theme.css').style.paddingLeft
    )
    expect(useAppStore.getState().settings?.sourceControlViewMode).toBe('list')
  })

  it('offers branch compare entries in the more menu only when one repository is visible', async () => {
    const firstRepo = makeRepo('first')
    const secondRepo = makeRepo('second')
    entriesByWorktree.set(firstRepo.worktreeId, [
      { path: 'src/a.ts', status: 'modified', area: 'unstaged' }
    ])
    entriesByWorktree.set(secondRepo.worktreeId, [
      { path: 'src/b.ts', status: 'modified', area: 'unstaged' }
    ])
    const refreshRepo = vi.fn(async () => {})
    setupLiveSelection([firstRepo, secondRepo], [firstRepo.key], firstRepo.key)

    const singleView = renderPane({
      repos: [firstRepo, secondRepo],
      refreshRepo
    })
    await vi.waitFor(() => {
      expect(screen.getByRole('menuitem', { name: /Change Base Ref/ })).toBeTruthy()
      expect(screen.getByRole('menuitem', { name: /Refresh branch compare/ })).toBeTruthy()
    })
    singleView.unmount()

    act(() => {
      useScmViewStore.getState().selectRepo(secondRepo.key, 'toggle')
    })
    renderPane({
      repos: [firstRepo, secondRepo],
      refreshRepo
    })
    await vi.waitFor(() => {
      expect(screen.queryByRole('menuitem', { name: /Change Base Ref/ })).toBeNull()
      expect(screen.queryByRole('menuitem', { name: /Refresh branch compare/ })).toBeNull()
    })
    expect(
      within(screen.getByRole('menu')).getByRole('menuitem', { name: 'View as tree' })
    ).toBeTruthy()
  })
})
