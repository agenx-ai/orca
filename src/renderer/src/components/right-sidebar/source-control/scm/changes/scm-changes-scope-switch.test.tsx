// @vitest-environment happy-dom
import { useMemo, useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
import type { GitStatusEntry } from '../../../../../../../shared/git/status/git-status-types'
import type { GitBranchChangeEntry } from '../../../../../../../shared/git/diff/git-diff-compare-types'
import { resolveSourceControlGroupOrder } from '../../../../../../../shared/source-control/listing/source-control-section-order'
import { getDefaultSettings } from '../../../../../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../../../../../shared/settings/global-settings-types'
import type { ScmRepo } from '../repos/scm-repo-types'
import { useSourceControlFileProjection } from '../../listing/use-file-projection'
import { normalizeSourceControlViewMode } from '../../commit/commit-drafts'
import type { SourceControlChangeScope } from '../../panel/change-scope'

vi.mock('@/i18n/use-translate', () => {
  const translate = (_key: string, fallback: string, params?: Record<string, unknown>): string => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  }
  return {
    useTranslate: () => translate,
    useIntlLocale: () => 'en-US',
    getIntlLocale: () => 'en-US'
  }
})
vi.mock('@/i18n/i18n', () => {
  const translate = (_key: string, fallback: string, params?: Record<string, unknown>): string => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  }
  return {
    i18n: { language: 'en' },
    getIntlLocale: () => 'en-US',
    translate
  }
})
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
const TREE_SETTINGS: GlobalSettings = {
  ...getDefaultSettings('/home/test'),
  sourceControlViewMode: 'list'
}
const ENTRIES: GitStatusEntry[] = [
  { path: 'src/work.ts', status: 'modified', area: 'unstaged' },
  { path: 'src/staged.ts', status: 'modified', area: 'staged' }
]
const BRANCH_ENTRIES: GitBranchChangeEntry[] = [
  { path: 'src/branch.ts', status: 'modified', added: 1, removed: 0 }
]
const COMMIT_FILES: GitBranchChangeEntry[] = [
  { path: 'src/commit-file.ts', status: 'modified', added: 3, removed: 1 }
]
const COMMIT = {
  id: 'abcdef1'.padEnd(40, '0'),
  displayId: 'abcdef1',
  parentIds: [],
  subject: 'Branch commit',
  message: 'Branch commit',
  author: 'Dev',
  timestamp: 1_763_000_000_000
}
const PAGE = {
  items: [COMMIT],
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
const SUMMARY = {
  baseRef: 'origin/main',
  baseOid: 'base-1',
  compareRef: 'feature',
  headOid: 'head-1',
  mergeBase: 'base-1',
  changedFiles: 3,
  status: 'ready' as const,
  commitsAhead: 1
}

function useScopedMockModel(repo: ScmRepo) {
  const viewMode = useAppStore((state) =>
    normalizeSourceControlViewMode(state.settings?.sourceControlViewMode)
  )
  const groupOrder = useAppStore((state) =>
    resolveSourceControlGroupOrder(state.settings?.sourceControlGroupOrder)
  )
  const [changeScope, setChangeScope] = useState<SourceControlChangeScope>({ kind: 'all' })
  const [changeScopeMenuOpen, setChangeScopeMenuOpen] = useState(false)
  const [collapsedSections] = useState<Set<string>>(() => new Set<string>())
  const [collapsedTreeDirs] = useState<Set<string>>(() => new Set<string>())
  const projection = useSourceControlFileProjection({
    entries: ENTRIES,
    branchEntries: BRANCH_ENTRIES,
    changeScopeKind: changeScope.kind,
    commitScopeEntries: changeScope.kind === 'commit' ? COMMIT_FILES : null,
    filterQuery: '',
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
      activeGitStatusHead: 'head-1',
      activeOpenRowKeys: EMPTY_STRING_SET,
      activeRepo,
      activeRepoTarget: repo.target,
      activeWorktree,
      activeWorktreeId: repo.worktreeId,
      branchEntries: BRANCH_ENTRIES,
      branchLineTotal: null,
      branchSummary: SUMMARY,
      bulkStagePaths: [],
      bulkUnstagePaths: [],
      changeScope,
      changeScopeMenuOpen,
      clearSelection: NOOP,
      collapsedSections,
      collapsedTreeDirs,
      commitScopeFiles:
        changeScope.kind === 'commit'
          ? { commitId: changeScope.commit.id, status: 'ready' as const, entries: COMMIT_FILES }
          : null,
      compareBaseRef: null,
      conflictOperation: 'unknown' as const,
      continueAction: null,
      diffCommentCount: 0,
      displaySections,
      entries: ENTRIES,
      expandedSubmoduleKeys: EMPTY_STRING_SET,
      fileFilterState,
      fileListScrollElement: null,
      filterExpanded: false,
      filterQuery: '',
      filteredBranchEntries,
      getDiffCommentCount: () => 0,
      gitHistoryContextKey: repo.key,
      gitHistoryState: { status: 'ready' as const, result: PAGE },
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
      hasUncommittedEntries: true,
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
      setChangeScope: (scope: SourceControlChangeScope) => {
        setChangeScope(scope)
      },
      setChangeScopeMenuOpen,
      setDiffCommentsExpanded: NOOP,
      setSourceControlRoot: NOOP,
      sourceControlAiActionsVisible: false,
      sourceControlViewMode: viewMode,
      stageEntries: NOOP_ASYNC,
      statusReadError: undefined,
      suppressedGitHubPRState: null,
      toggleSection: NOOP,
      toggleSubmodule: NOOP,
      toggleTreeDir: NOOP,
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
    changeScope,
    changeScopeMenuOpen,
    collapsedSections,
    collapsedTreeDirs,
    displaySections,
    fileFilterState,
    filteredBranchEntries,
    normalizedFilter,
    repo,
    unfilteredDisplaySectionsById,
    viewMode,
    visibleBranchTreeRows,
    visibleListRowsBySection,
    visibleTreeRowsBySection
  ])
}

vi.mock('@/components/right-sidebar/source-control/scm/changes/use-scm-changes-model', () => ({
  useScmChangesModel: (_base: unknown, repo: ScmRepo) => useScopedMockModel(repo)
}))

import { useScmChangesPane } from './use-scm-changes-pane'

function makeRepo(name: string): ScmRepo {
  return {
    key: `local::nested:${name}`,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: `wt-${name}`,
    worktreePath: `/workspace/${name}`,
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

function PaneHarness({ repos }: { repos: readonly ScmRepo[] }): React.JSX.Element {
  const pane = useScmChangesPane({
    repos,
    refreshRepo: async () => {},
    layoutKey: 'scm-changes-scope-switch-test'
  })
  return (
    <div>
      <h1>{pane.title}</h1>
      <span data-testid="pane-description">{pane.description}</span>
      <DropdownMenu open>
        <DropdownMenuTrigger asChild>
          <button type="button">Open Changes menu</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>{pane.menu}</DropdownMenuContent>
      </DropdownMenu>
      {pane.children}
    </div>
  )
}

const ORIGINAL_ACTIVE_WORKSPACE_KEY = useAppStore.getState().activeWorkspaceKey
const ORIGINAL_ACTIVE_WORKTREE_ID = useAppStore.getState().activeWorktreeId
const ORIGINAL_SETTINGS = useAppStore.getState().settings
const ORIGINAL_UPDATE_SETTINGS = useAppStore.getState().updateSettings

beforeEach(() => {
  window.localStorage.clear()
  useAppStore.setState({
    settings: TREE_SETTINGS,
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

function liveSelection(repos: readonly ScmRepo[], selectedKeys: string[], activeKey: string) {
  useAppStore.setState({
    activeWorkspaceKey: `worktree:${activeKey}`,
    activeWorktreeId: activeKey,
    settings: TREE_SETTINGS
  })
  const scopeKey = selectScmScopeKey(useAppStore.getState())
  if (scopeKey === null) {
    throw new Error('Expected a live SCM scope')
  }
  useScmViewStore.getState().publishRepos({ key: scopeKey, persistKey: null }, repos)
  for (const key of selectedKeys) {
    useScmViewStore.getState().selectRepo(key, key === selectedKeys[0] ? 'single' : 'toggle')
  }
  if (activeKey !== selectedKeys.at(-1)) {
    useScmViewStore.getState().focusRepo(activeKey)
  }
}

async function openScopeSubmenu(): Promise<HTMLElement> {
  const openSubmenu = document.querySelector('[data-slot="dropdown-menu-sub-content"]')
  if (openSubmenu instanceof HTMLElement) {
    return openSubmenu
  }
  const trigger = await screen.findByTestId('scm-changes-scope-trigger')
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'ArrowRight' })
  return waitFor(() => {
    const element = document.querySelector('[data-slot="dropdown-menu-sub-content"]')
    if (!(element instanceof HTMLElement)) {
      throw new Error('Scope submenu did not open')
    }
    return element
  })
}

function hasUncommittedFile(path: string): boolean {
  return Boolean(
    document.querySelector(
      `[data-testid="source-control-entry"][data-source-control-path="${path}"]`
    )
  )
}

function hasBranchFile(path: string): boolean {
  return Boolean(
    document.querySelector(
      `[data-source-control-area="branch"][data-source-control-path="${path}"]`
    )
  )
}

describe('Changes Scope switching updates title and file list together', () => {
  it('switches from All changes to Uncommitted and a picked commit with the title and rows in sync', async () => {
    const repo = makeRepo('scope')
    liveSelection([repo], [repo.key], repo.key)
    render(
      <TooltipProvider>
        <PaneHarness repos={[repo]} />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(hasUncommittedFile('src/work.ts')).toBe(true)
      expect(hasBranchFile('src/branch.ts')).toBe(true)
    })
    expect(screen.getByTestId('pane-description').textContent).toBe('')
    expect(document.querySelector('h1')?.textContent).toBe('Changes')

    await openScopeSubmenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Uncommitted/ }))
    await waitFor(() =>
      expect(screen.getByTestId('pane-description').textContent).toBe('Uncommitted')
    )
    expect(hasUncommittedFile('src/work.ts')).toBe(true)
    expect(hasUncommittedFile('src/staged.ts')).toBe(true)
    expect(hasBranchFile('src/branch.ts')).toBe(false)

    act(() => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    })
    await openScopeSubmenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Branch commit/ }))
    await waitFor(() =>
      expect(screen.getByTestId('pane-description').textContent).toBe('Branch commit')
    )
    expect(hasUncommittedFile('src/work.ts')).toBe(false)
    expect(hasBranchFile('src/branch.ts')).toBe(false)
    await waitFor(() => expect(hasBranchFile('src/commit-file.ts')).toBe(true))

    await openScopeSubmenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: /All changes/ }))
    await waitFor(() => expect(screen.getByTestId('pane-description').textContent).toBe(''))
    await waitFor(() => {
      expect(hasUncommittedFile('src/work.ts')).toBe(true)
      expect(hasBranchFile('src/branch.ts')).toBe(true)
      expect(hasBranchFile('src/commit-file.ts')).toBe(false)
    })
  })
})
