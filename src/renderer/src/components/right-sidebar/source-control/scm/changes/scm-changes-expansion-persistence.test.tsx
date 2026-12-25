// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { GitStatusEntry } from '../../../../../../../shared/git/status/git-status-types'
import type { Repo } from '../../../../../../../shared/repository/repo-types'
import { DEFAULT_DISABLED_TUI_AGENTS } from '../../../../../../../shared/agent-launch/catalog/tui-agent-selection'
import * as sourceControlAiSettings from '../../../../../../../shared/source-control/ai/settings/source-control-ai-settings'
import { DEFAULT_SOURCE_CONTROL_GROUP_ORDER } from '../../../../../../../shared/source-control/listing/source-control-group-order'
import type { ScmRepo } from '../repos/scm-repo-types'
import { useSourceControlFileProjection } from '../../listing/use-file-projection'
import type { SourceControlRenderSettings } from '../../listing/use-worktree-context'
import { useSourceControlPanelViewState } from '../../panel/use-panel-view-state'
import { loadScmChangesExpansion } from './scm-changes-expansion-persistence'

const STORAGE_KEY = 'orca.scm.changes.v1'

const EMPTY_STRING_SET = new Set<string>()
const EMPTY_SUBMODULE_STATUS = {}
const NOOP = (): void => {}
const NOOP_ASYNC = async (): Promise<void> => {}

const TREE_SETTINGS: SourceControlRenderSettings = {
  sourceControlAi: sourceControlAiSettings.getDefaultSourceControlAiSettings(),
  commitMessageAi: sourceControlAiSettings.getDefaultCommitMessageAiSettings(),
  defaultTuiAgent: null,
  disabledTuiAgents: [...DEFAULT_DISABLED_TUI_AGENTS],
  agentCmdOverrides: {},
  agentDefaultArgs: {},
  terminalWindowsShell: 'powershell.exe',
  sourceControlViewMode: 'tree',
  sourceControlGroupOrder: DEFAULT_SOURCE_CONTROL_GROUP_ORDER,
  sourceControlCompareAgainstUpstream: false
}

const REPO_ENTRIES: Record<string, GitStatusEntry[]> = {
  'wt-api': [
    { path: 'packages/core/index.ts', status: 'modified', area: 'staged' },
    { path: 'src/ui/button.tsx', status: 'modified', area: 'unstaged' }
  ],
  'wt-web': [
    { path: 'packages/core/theme.ts', status: 'modified', area: 'staged' },
    { path: 'src/ui/panel.tsx', status: 'modified', area: 'unstaged' }
  ]
}

function useMockedScmChangesModel(repo: ScmRepo) {
  const activeRepo: Repo = {
    id: repo.worktreeId,
    path: repo.worktreePath,
    displayName: repo.name,
    badgeColor: '#000',
    addedAt: 1
  }
  const activeWorktree = makeWorktree({
    id: repo.worktreeId,
    repoId: activeRepo.id,
    path: repo.worktreePath
  })
  const entries = REPO_ENTRIES[repo.worktreeId] ?? []
  const viewState = useSourceControlPanelViewState({
    activeWorktreeId: repo.worktreeId,
    owner: repo.key,
    settings: TREE_SETTINGS,
    updateSettings: NOOP_ASYNC
  })
  const projection = useSourceControlFileProjection({
    entries,
    branchEntries: [],
    changeScopeKind: 'uncommitted',
    filterQuery: '',
    sourceControlGroupOrder: viewState.sourceControlGroupOrder,
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    isFolder: false,
    collapsedTreeDirs: viewState.collapsedTreeDirs,
    expandedSubmoduleKeys: EMPTY_STRING_SET,
    submoduleStatusByKey: EMPTY_SUBMODULE_STATUS,
    sourceControlViewMode: viewState.sourceControlViewMode,
    collapsedSections: viewState.collapsedSections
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
    changeScope: { kind: 'uncommitted' } as const,
    changeScopeMenuOpen: false,
    clearSelection: NOOP,
    collapsedSections: viewState.collapsedSections,
    collapsedTreeDirs: viewState.collapsedTreeDirs,
    commitScopeFiles: null,
    compareBaseRef: null,
    conflictOperation: 'unknown' as const,
    continueAction: null,
    diffCommentCount: 0,
    displaySections: projection.displaySections,
    entries,
    expandedSubmoduleKeys: EMPTY_STRING_SET,
    fileFilterState: projection.fileFilterState,
    fileListScrollElement: null,
    filterExpanded: false,
    filterQuery: '',
    filteredBranchEntries: projection.filteredBranchEntries,
    getDiffCommentCount: () => 0,
    gitHistoryContextKey: repo.key,
    gitHistoryState: { status: 'idle', items: [], hasMore: false },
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
    normalizedFilter: projection.normalizedFilter,
    openAllDiffs: NOOP,
    openBranchAllDiffs: NOOP,
    openCommitFile: NOOP,
    openCommittedDiff: NOOP,
    openConflictReview: NOOP,
    openHistoryCommitDiff: NOOP,
    openHostedReviewInChecks: NOOP,
    operationStore: { getState: () => ({ draft: '' }) },
    primaryAction: { kind: 'commit', disabled: false, title: 'Commit' },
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
    sourceControlViewMode: viewState.sourceControlViewMode,
    stageEntries: NOOP_ASYNC,
    statusReadError: undefined,
    suppressedGitHubPRState: null,
    toggleSection: viewState.toggleSection,
    toggleSubmodule: NOOP,
    toggleTreeDir: viewState.toggleTreeDir,
    unfilteredDisplaySectionsById: projection.unfilteredDisplaySectionsById,
    unresolvedConflictReviewEntries: [],
    unresolvedConflicts: [],
    unstageEntries: NOOP_ASYNC,
    visibleBranchTreeRows: projection.visibleBranchTreeRows,
    visibleCreatePrHeaderAction: false,
    visibleListRowsBySection: projection.visibleListRowsBySection,
    visibleTreeRowsBySection: projection.visibleTreeRowsBySection,
    worktreePath: repo.worktreePath
  }
}

vi.mock('../../panel/section-viewport-presence', () => ({
  useSectionOnScreen: () => [() => {}, true]
}))

vi.mock('../../../../status-bar/use-scm-repo-status-bar', () => ({
  useScmRepoStatusBar: () => ({
    view: null,
    busyKind: null,
    canWrite: true,
    runSync: () => {}
  })
}))

vi.mock('../../sync/git-graph-open-button', () => ({
  useGitGraphSupport: () => ({ support: false })
}))

vi.mock('../repos/use-scm-repo-reachable', () => ({
  useScmRepoReachable: () => true
}))

vi.mock('../../panel/use-panel-model', () => ({
  useSourceControlPanelModel: () => ({})
}))

vi.mock('../../panel/panel-dialogs', () => ({
  SourceControlPanelDialogs: () => null
}))

vi.mock('../../panel/commit-surface', () => ({
  SourceControlCommitSurface: () => null
}))

vi.mock('../../folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))

vi.mock('@/runtime/source-control/git/git-commit-actions-capability', () => ({
  useGitCommitActionsSupport: () => ({ supported: true })
}))

vi.mock('../../listing/uncommitted-entry-row', () => ({
  UncommittedEntryRow: ({ entry }: { entry: GitStatusEntry }) => (
    <div data-testid="scm-file-row" data-area={entry.area} data-path={entry.path}>
      {entry.path}
    </div>
  )
}))

vi.mock('./use-scm-changes-model', () => ({
  useScmChangesModel: (_base: unknown, repo: ScmRepo) => useMockedScmChangesModel(repo)
}))

import { ScmChangesRepoNode } from './scm-changes-repo-node'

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

const REPO_API = makeRepo('api')
const REPO_WEB = makeRepo('web')

function WorkspaceChanges({ persistKey }: { persistKey: string }): React.JSX.Element {
  return (
    <TooltipProvider>
      <ScmChangesRepoNode
        repo={REPO_API}
        single={false}
        persistKey={persistKey}
        scopeMenuOpen={false}
        onRefresh={NOOP}
      />
      <ScmChangesRepoNode
        repo={REPO_WEB}
        single={false}
        persistKey={persistKey}
        scopeMenuOpen={false}
        onRefresh={NOOP}
      />
    </TooltipProvider>
  )
}

function repoSection(repo: ScmRepo): HTMLElement {
  const section = document.querySelector(`section[data-scm-changes-repo="${repo.key}"]`)
  if (!(section instanceof HTMLElement)) {
    throw new Error(`Expected repo section for ${repo.key}`)
  }
  return section
}

function repoToggleButton(repo: ScmRepo): HTMLButtonElement {
  const row = within(repoSection(repo)).getByTestId('scm-changes-repo-row')
  const button = row.querySelector('button[aria-expanded]')
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Expected repo toggle button for ${repo.name}`)
  }
  return button
}

function sectionToggleButton(repo: ScmRepo, section: 'staged' | 'unstaged'): HTMLElement {
  const pattern = section === 'staged' ? /^Staged Changes\b/ : /^Changes\b/
  return within(repoSection(repo)).getByRole('button', { name: pattern })
}

function directoryToggleButton(repo: ScmRepo, dirName: string): HTMLElement {
  return within(repoSection(repo)).getByRole('button', { name: dirName })
}

function queryDirectoryToggleButton(repo: ScmRepo, dirName: string): HTMLElement | null {
  return within(repoSection(repo)).queryByRole('button', { name: dirName })
}

function queryFileRow(repo: ScmRepo, filePath: string): HTMLElement | null {
  const rows = within(repoSection(repo)).queryAllByTestId('scm-file-row')
  return rows.find((row) => row.getAttribute('data-path') === filePath) ?? null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readStoredExpansionMap(): Record<string, Record<string, unknown>> {
  const raw = window.localStorage.getItem(STORAGE_KEY)
  expect(raw).not.toBeNull()
  const parsed: unknown = JSON.parse(raw ?? '{}')
  expect(isRecord(parsed)).toBe(true)
  const result: Record<string, Record<string, unknown>> = {}
  if (isRecord(parsed)) {
    for (const [scopeKey, scopeValue] of Object.entries(parsed)) {
      if (isRecord(scopeValue)) {
        result[scopeKey] = scopeValue
      }
    }
  }
  return result
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.clearAllMocks()
})

describe('Changes repo/section/directory expansion persistence per workspace', () => {
  it('persists repo, section, and directory disclosure through real Changes components across workspace switches and remounts', () => {
    const view = render(<WorkspaceChanges persistKey="workspace-a" />)

    // Initial state: both repos, staged/unstaged sections, directories, and files are expanded.
    expect(repoToggleButton(REPO_API).getAttribute('aria-expanded')).toBe('true')
    expect(repoToggleButton(REPO_WEB).getAttribute('aria-expanded')).toBe('true')
    expect(sectionToggleButton(REPO_API, 'staged').getAttribute('aria-expanded')).toBe('true')
    expect(sectionToggleButton(REPO_API, 'unstaged').getAttribute('aria-expanded')).toBe('true')
    expect(directoryToggleButton(REPO_API, 'packages/core').getAttribute('aria-expanded')).toBe(
      'true'
    )
    expect(directoryToggleButton(REPO_API, 'src/ui').getAttribute('aria-expanded')).toBe('true')
    expect(queryFileRow(REPO_API, 'packages/core/index.ts')).not.toBeNull()
    expect(queryFileRow(REPO_API, 'src/ui/button.tsx')).not.toBeNull()

    // Workspace A: collapse api's Staged Changes section, api's src/ui directory, and web repo.
    fireEvent.click(sectionToggleButton(REPO_API, 'staged'))
    fireEvent.click(directoryToggleButton(REPO_API, 'src/ui'))
    fireEvent.click(repoToggleButton(REPO_WEB))

    expect(sectionToggleButton(REPO_API, 'staged').getAttribute('aria-expanded')).toBe('false')
    expect(queryDirectoryToggleButton(REPO_API, 'packages/core')).toBeNull()
    expect(queryFileRow(REPO_API, 'packages/core/index.ts')).toBeNull()
    expect(sectionToggleButton(REPO_API, 'unstaged').getAttribute('aria-expanded')).toBe('true')
    expect(directoryToggleButton(REPO_API, 'src/ui').getAttribute('aria-expanded')).toBe('false')
    expect(queryFileRow(REPO_API, 'src/ui/button.tsx')).toBeNull()
    expect(repoToggleButton(REPO_WEB).getAttribute('aria-expanded')).toBe('false')
    expect(within(repoSection(REPO_WEB)).queryByRole('button', { name: /^Changes\b/ })).toBeNull()

    // Confirm production-computed section and directory keys were persisted under workspace-a.
    const storedAfterA = readStoredExpansionMap()
    expect(storedAfterA['workspace-a']?.[REPO_API.key]).toEqual({
      sections: ['staged'],
      dirs: ['dir::unstaged::src/ui']
    })
    expect(storedAfterA['workspace-a']?.[REPO_WEB.key]).toEqual({
      collapsed: true
    })

    // Switch to workspace B: starts fully expanded, unaffected by workspace A.
    view.rerender(<WorkspaceChanges persistKey="workspace-b" />)
    expect(repoToggleButton(REPO_API).getAttribute('aria-expanded')).toBe('true')
    expect(repoToggleButton(REPO_WEB).getAttribute('aria-expanded')).toBe('true')
    expect(sectionToggleButton(REPO_API, 'staged').getAttribute('aria-expanded')).toBe('true')
    expect(directoryToggleButton(REPO_API, 'src/ui').getAttribute('aria-expanded')).toBe('true')
    expect(queryFileRow(REPO_API, 'src/ui/button.tsx')).not.toBeNull()
    expect(sectionToggleButton(REPO_WEB, 'unstaged').getAttribute('aria-expanded')).toBe('true')
    expect(directoryToggleButton(REPO_WEB, 'packages/core').getAttribute('aria-expanded')).toBe(
      'true'
    )

    // Workspace B: collapse api repo, web's Changes section, and web's packages/core directory.
    fireEvent.click(repoToggleButton(REPO_API))
    fireEvent.click(sectionToggleButton(REPO_WEB, 'unstaged'))
    fireEvent.click(directoryToggleButton(REPO_WEB, 'packages/core'))

    expect(repoToggleButton(REPO_API).getAttribute('aria-expanded')).toBe('false')
    expect(within(repoSection(REPO_API)).queryByRole('button', { name: /^Changes\b/ })).toBeNull()
    expect(sectionToggleButton(REPO_WEB, 'staged').getAttribute('aria-expanded')).toBe('true')
    expect(sectionToggleButton(REPO_WEB, 'unstaged').getAttribute('aria-expanded')).toBe('false')
    expect(queryDirectoryToggleButton(REPO_WEB, 'src/ui')).toBeNull()
    expect(directoryToggleButton(REPO_WEB, 'packages/core').getAttribute('aria-expanded')).toBe(
      'false'
    )
    expect(queryFileRow(REPO_WEB, 'packages/core/theme.ts')).toBeNull()

    // Switch back to workspace A: restores workspace A's three layers without leaking workspace B.
    view.rerender(<WorkspaceChanges persistKey="workspace-a" />)
    expect(repoToggleButton(REPO_API).getAttribute('aria-expanded')).toBe('true')
    expect(sectionToggleButton(REPO_API, 'staged').getAttribute('aria-expanded')).toBe('false')
    expect(sectionToggleButton(REPO_API, 'unstaged').getAttribute('aria-expanded')).toBe('true')
    expect(directoryToggleButton(REPO_API, 'src/ui').getAttribute('aria-expanded')).toBe('false')
    expect(queryFileRow(REPO_API, 'src/ui/button.tsx')).toBeNull()
    expect(repoToggleButton(REPO_WEB).getAttribute('aria-expanded')).toBe('false')
    expect(within(repoSection(REPO_WEB)).queryByRole('button', { name: /^Changes\b/ })).toBeNull()

    // Simulate reload: unmount completely and remount fresh instances for both workspaces.
    view.unmount()

    const reloadedA = render(<WorkspaceChanges persistKey="workspace-a" />)
    expect(repoToggleButton(REPO_API).getAttribute('aria-expanded')).toBe('true')
    expect(sectionToggleButton(REPO_API, 'staged').getAttribute('aria-expanded')).toBe('false')
    expect(queryDirectoryToggleButton(REPO_API, 'packages/core')).toBeNull()
    expect(sectionToggleButton(REPO_API, 'unstaged').getAttribute('aria-expanded')).toBe('true')
    expect(directoryToggleButton(REPO_API, 'src/ui').getAttribute('aria-expanded')).toBe('false')
    expect(queryFileRow(REPO_API, 'src/ui/button.tsx')).toBeNull()
    expect(repoToggleButton(REPO_WEB).getAttribute('aria-expanded')).toBe('false')
    reloadedA.unmount()

    render(<WorkspaceChanges persistKey="workspace-b" />)
    expect(repoToggleButton(REPO_API).getAttribute('aria-expanded')).toBe('false')
    expect(within(repoSection(REPO_API)).queryByRole('button', { name: /^Changes\b/ })).toBeNull()
    expect(repoToggleButton(REPO_WEB).getAttribute('aria-expanded')).toBe('true')
    expect(sectionToggleButton(REPO_WEB, 'staged').getAttribute('aria-expanded')).toBe('true')
    expect(directoryToggleButton(REPO_WEB, 'packages/core').getAttribute('aria-expanded')).toBe(
      'false'
    )
    expect(queryFileRow(REPO_WEB, 'packages/core/theme.ts')).toBeNull()
    expect(sectionToggleButton(REPO_WEB, 'unstaged').getAttribute('aria-expanded')).toBe('false')
    expect(queryDirectoryToggleButton(REPO_WEB, 'src/ui')).toBeNull()
  })

  it('removes fully expanded repo entries from localStorage JSON when re-expanded via UI controls', () => {
    render(<WorkspaceChanges persistKey="workspace-prune" />)

    // Collapse api section/dir and collapse web repo.
    fireEvent.click(sectionToggleButton(REPO_API, 'staged'))
    fireEvent.click(directoryToggleButton(REPO_API, 'src/ui'))
    fireEvent.click(repoToggleButton(REPO_WEB))

    const storedCollapsed = readStoredExpansionMap()
    expect(Object.hasOwn(storedCollapsed['workspace-prune'] ?? {}, REPO_API.key)).toBe(true)
    expect(Object.hasOwn(storedCollapsed['workspace-prune'] ?? {}, REPO_WEB.key)).toBe(true)

    // Re-expand api completely: api entry must be deleted from persisted JSON while web stays.
    fireEvent.click(sectionToggleButton(REPO_API, 'staged'))
    fireEvent.click(directoryToggleButton(REPO_API, 'src/ui'))
    expect(queryFileRow(REPO_API, 'packages/core/index.ts')).not.toBeNull()
    expect(queryFileRow(REPO_API, 'src/ui/button.tsx')).not.toBeNull()

    const storedAfterApiExpanded = readStoredExpansionMap()
    expect(Object.hasOwn(storedAfterApiExpanded['workspace-prune'] ?? {}, REPO_API.key)).toBe(false)
    expect(storedAfterApiExpanded['workspace-prune']?.[REPO_WEB.key]).toEqual({ collapsed: true })

    // Re-expand web as well: web entry is also removed from persisted JSON.
    fireEvent.click(repoToggleButton(REPO_WEB))
    expect(sectionToggleButton(REPO_WEB, 'staged').getAttribute('aria-expanded')).toBe('true')

    const storedAllExpanded = readStoredExpansionMap()
    expect(Object.hasOwn(storedAllExpanded['workspace-prune'] ?? {}, REPO_WEB.key)).toBe(false)
    expect(storedAllExpanded['workspace-prune']).toEqual({})
  })

  it('falls back cleanly to all-expanded defaults when localStorage contains malformed JSON', () => {
    window.localStorage.setItem(STORAGE_KEY, '{not-json')

    expect(loadScmChangesExpansion('workspace-corrupt', REPO_API.key)).toEqual({
      collapsed: false,
      sections: [],
      dirs: []
    })

    render(<WorkspaceChanges persistKey="workspace-corrupt" />)
    expect(repoToggleButton(REPO_API).getAttribute('aria-expanded')).toBe('true')
    expect(repoToggleButton(REPO_WEB).getAttribute('aria-expanded')).toBe('true')
    expect(sectionToggleButton(REPO_API, 'staged').getAttribute('aria-expanded')).toBe('true')
    expect(sectionToggleButton(REPO_API, 'unstaged').getAttribute('aria-expanded')).toBe('true')
    expect(directoryToggleButton(REPO_API, 'src/ui').getAttribute('aria-expanded')).toBe('true')
    expect(queryFileRow(REPO_API, 'src/ui/button.tsx')).not.toBeNull()
    expect(screen.getAllByTestId('scm-changes-repo-row')).toHaveLength(2)
  })
})
