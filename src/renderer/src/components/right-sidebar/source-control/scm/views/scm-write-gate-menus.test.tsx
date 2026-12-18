// @vitest-environment happy-dom

import React, { useMemo, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { runtimeEnvironmentStatusFromSnapshot } from '../../../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type {
  GitHistoryItem,
  GitHistoryItemRef
} from '../../../../../../../shared/git/history/git-history-types'
import type { GitStashEntry } from '../../../../../../../shared/git/stash/git-stash'
import type { GitTagEntry } from '../../../../../../../shared/git/tags/git-tag'
import type { GitRemoteEntry } from '../../../../../../../shared/git/remotes/git-remote-entry'
import type { ScmRepo } from '../repos/scm-repo-types'
import { ScmWriteGateProvider } from '../repos/scm-write-gate'
import { useScmViewWrite } from './use-scm-view-write'
import { BranchNodeMenu, type BranchNodeActions } from './branches/branch-node-menu'
import { useBranchWriteActions } from './branches/use-branch-write-actions'
import { CommitNodeMenu, type CommitNodeActions } from './commits/commit-node-menu'
import { CommitWriteActionsProvider } from './commits/commit-write-actions'
import { RemoteNodeMenu, type RemoteNodeActions } from './remotes/remote-node-menu'
import { StashNodeMenu } from './stashes/stash-node-menu'
import { useStashActions } from './stashes/use-stash-actions'
import { TagNodeMenu } from './tags/tag-node-menu'
import { useTagActions } from './tags/use-tag-actions'
import { useScmChangesModel } from '../changes/use-scm-changes-model'

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(async () => true),
  mergeRuntimeGitRef: vi.fn(async () => ({ outcome: 'landed' })),
  rebaseRuntimeGitOntoRef: vi.fn(async () => ({ outcome: 'landed' })),
  revertRuntimeGit: vi.fn(async () => ({ outcome: 'landed' })),
  cherryPickRuntimeGit: vi.fn(async () => ({ outcome: 'landed' })),
  applyRuntimeGitStash: vi.fn(async () => ({ stashKept: false })),
  fetchRuntimeGitRemote: vi.fn(async (_context: unknown, _remoteName: string) => {}),
  callRuntimeRpc: vi.fn(async () => undefined),
  readScmRepoStatus: vi.fn(async () => {}),
  handlePrimaryClick: vi.fn()
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  },
  useIntlLocale: () => 'en-US'
}))
vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn() }
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => mocks.confirm
}))
vi.mock('@/components/right-sidebar/source-control/folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))
vi.mock('@/runtime/source-control/git/runtime-git-ref-actions-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  mergeRuntimeGitRef: mocks.mergeRuntimeGitRef,
  rebaseRuntimeGitOntoRef: mocks.rebaseRuntimeGitOntoRef,
  undoRuntimeGitCommit: vi.fn(async () => {}),
  resetRuntimeGit: vi.fn(async () => {})
}))
vi.mock(
  '@/runtime/source-control/git/runtime-git-commit-actions-client',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    revertRuntimeGit: mocks.revertRuntimeGit,
    cherryPickRuntimeGit: mocks.cherryPickRuntimeGit,
    createRuntimeGitBranch: vi.fn(async () => {})
  })
)
vi.mock('@/runtime/source-control/git/runtime-git-stash-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  applyRuntimeGitStash: mocks.applyRuntimeGitStash
}))
vi.mock('@/runtime/source-control/git/runtime-git-remote-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchRuntimeGitRemote: mocks.fetchRuntimeGitRemote
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  callRuntimeRpc: mocks.callRuntimeRpc
}))
vi.mock('../repos/scm-repo-status-read', () => ({
  readScmRepoStatus: mocks.readScmRepoStatus
}))
vi.mock('../repos/scm-repo-head-move-blocker', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requireScmRepoHeadMovable: vi.fn(async () => {})
}))
vi.mock('../repos/scm-repo-switch-blocker', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requireScmRepoSwitchable: vi.fn(async () => {})
}))
vi.mock(
  '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useStructuredAgentSessionHostCapabilityState: () => 'supported'
  })
)
vi.mock('../changes/use-rebase-continue', () => ({ useRebaseContinue: () => null }))
vi.mock('../changes/use-sequencer-continue', () => ({ useSequencerContinue: () => null }))

const ENVIRONMENT_ID = 'env-1'

const REPO: ScmRepo = {
  key: `runtime:${ENVIRONMENT_ID}::repo`,
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'repo:/a',
  worktreePath: '/work/a',
  executionHostId: `runtime:${ENVIRONMENT_ID}`,
  connectionId: null,
  target: { kind: 'environment', environmentId: ENVIRONMENT_ID },
  name: 'a',
  pathLabel: 'a',
  hostLabel: 'Build host',
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}

const BRANCH: GitHistoryItemRef = {
  id: 'refs/heads/topic',
  name: 'topic',
  category: 'branches',
  upstream: {
    name: 'origin/topic',
    ahead: 1,
    behind: 0,
    remote: 'origin',
    remoteRef: 'refs/heads/topic'
  }
}

const COMMIT: GitHistoryItem = { id: 'c1', parentIds: [], subject: 'c1', message: 'c1' }

const STASH: GitStashEntry = {
  index: 1,
  selector: 'stash@{1}',
  commit: 'stash-commit',
  untrackedCommit: 'untracked-commit',
  message: 'On main: picked stash',
  branch: 'main',
  date: null
}

const STASH_ITEM: GitHistoryItem = {
  id: STASH.commit,
  parentIds: [],
  subject: STASH.message,
  message: STASH.message
}

const TAG: GitTagEntry = {
  name: 'v1',
  commit: 'tag-object',
  message: null,
  target: 'c1',
  date: null
}

const REMOTE: GitRemoteEntry = {
  name: 'origin',
  fetchUrl: 'git@example.com:repo.git',
  pushUrl: 'git@example.com:repo.git'
}

function disconnectedStatus(sequence = 1) {
  return runtimeEnvironmentStatusFromSnapshot({
    environmentId: ENVIRONMENT_ID,
    pairingRevision: 1,
    sequence,
    checkedAt: 0,
    transport: 'disconnected',
    verification: 'verified',
    status: null
  })
}

function connectedStatus(sequence = 2) {
  return runtimeEnvironmentStatusFromSnapshot({
    environmentId: ENVIRONMENT_ID,
    pairingRevision: 1,
    sequence,
    checkedAt: 1,
    transport: 'ready',
    verification: 'verified',
    status: {
      runtimeId: 'remote',
      rendererGraphEpoch: 0,
      graphStatus: 'ready',
      authoritativeWindowId: null,
      liveTabCount: 0,
      liveLeafCount: 0
    }
  })
}

function setHostStatus(status: ReturnType<typeof disconnectedStatus>): void {
  act(() => {
    useAppStore.setState({
      runtimeStatusByEnvironmentId: new Map([[ENVIRONMENT_ID, status]])
    })
  })
}

function setStore(): void {
  const worktree = makeWorktree({
    id: REPO.worktreeId,
    repoId: 'repo',
    path: REPO.worktreePath,
    head: 'head1'
  })
  useAppStore.setState({
    activeWorktreeId: REPO.worktreeId,
    activeWorkspaceExecutionHostId: REPO.executionHostId,
    repos: [{ id: 'repo', path: '/work/a', displayName: 'a', badgeColor: '', addedAt: 0 }],
    worktreesByRepo: { repo: [worktree] },
    gitStatusByWorktree: { [REPO.worktreeId]: [] },
    gitStatusHeadByWorktree: { [REPO.worktreeId]: 'head1' },
    gitStatusBranchByWorktree: { [REPO.worktreeId]: 'refs/heads/main' },
    gitConflictOperationByWorktree: { [REPO.worktreeId]: 'unknown' },
    remoteStatusesByWorktree: {
      [REPO.worktreeId]: { hasUpstream: true, upstreamName: 'origin/main', ahead: 0, behind: 0 }
    },
    remoteOperations: [],
    runtimeStatusByEnvironmentId: new Map([[ENVIRONMENT_ID, disconnectedStatus()]]),
    runtimeEnvironments: [],
    rightSidebarOpen: true,
    rightSidebarEffectiveTab: 'source-control'
  })
}

function ContextFrame({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <TooltipProvider>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button type="button" data-testid="context-trigger">
            row
          </button>
        </ContextMenuTrigger>
        {children}
      </ContextMenu>
    </TooltipProvider>
  )
}

function BranchHarness(): React.JSX.Element {
  const writes = useBranchWriteActions(REPO)
  const actions: BranchNodeActions = {
    switchTo: vi.fn(),
    compareWithHead: vi.fn(),
    compareWithUpstream: vi.fn(),
    compareWith: vi.fn(),
    merge: writes.merge,
    rebase: writes.rebase,
    push: writes.push,
    fetchBranch: writes.fetchBranch,
    rename: writes.rename,
    remove: writes.remove,
    removeRemote: writes.removeRemote,
    switchBusy: false,
    writeBusy: writes.busy,
    compareBlockedReason: null
  }
  return (
    <ContextFrame>
      <BranchNodeMenu branch={BRANCH} current={false} repo={REPO} actions={actions} />
    </ContextFrame>
  )
}

function CommitHarness(): React.JSX.Element {
  const actions: CommitNodeActions = {
    loadCommitFiles: vi.fn(async () => []),
    openHistoryCommitDiff: vi.fn(async () => {}),
    openCommitFile: vi.fn(),
    handleCommitAction: vi.fn()
  }
  return (
    <CommitWriteActionsProvider repo={REPO}>
      <ContextFrame>
        <CommitNodeMenu item={COMMIT} repo={REPO} actions={actions} />
      </ContextFrame>
    </CommitWriteActionsProvider>
  )
}

function StashHarness(): React.JSX.Element {
  const actions = useStashActions(REPO)
  const commitActions: CommitNodeActions = {
    loadCommitFiles: vi.fn(async () => []),
    openHistoryCommitDiff: vi.fn(async () => {}),
    openCommitFile: vi.fn(),
    handleCommitAction: vi.fn()
  }
  return (
    <ContextFrame>
      <StashNodeMenu
        entry={STASH}
        item={STASH_ITEM}
        actions={actions}
        commitActions={commitActions}
      />
    </ContextFrame>
  )
}

function TagHarness(): React.JSX.Element {
  const actions = useTagActions(REPO)
  return (
    <ContextFrame>
      <TagNodeMenu tag={TAG} repo={REPO} actions={actions} />
    </ContextFrame>
  )
}

function RemoteHarness(): React.JSX.Element {
  const write = useScmViewWrite(REPO)
  const actions: RemoteNodeActions = {
    fetch: (remote) => {
      void write.run(
        (context) => mocks.fetchRuntimeGitRemote(context, remote.name),
        'Fetched',
        'Failed'
      )
    },
    fetchBranch: vi.fn(),
    prune: vi.fn(),
    remove: vi.fn(),
    deleteBranch: vi.fn(),
    busy: write.busy
  }
  return (
    <ContextFrame>
      <RemoteNodeMenu remote={REMOTE} repo={REPO} actions={actions} />
    </ContextFrame>
  )
}

const MODEL_STUB = {
  activeConnectionId: null,
  activeGitStatusHead: 'head1',
  activeOpenRowKeys: new Set<string>(),
  activeRepo: { id: 'repo', path: '/work/a', displayName: 'a', badgeColor: '#000', addedAt: 0 },
  activeRepoTarget: REPO.target,
  activeWorktree: makeWorktree({
    id: REPO.worktreeId,
    repoId: 'repo',
    path: REPO.worktreePath,
    head: 'head1'
  }),
  activeWorktreeId: REPO.worktreeId,
  baseRebaseState: { kind: 'none' },
  branchEntries: [],
  branchLineTotal: null,
  branchSummary: null,
  bulkStagePaths: [],
  bulkUnstagePaths: [],
  changeScope: { kind: 'uncommitted' },
  changeScopeMenuOpen: false,
  clearSelection: () => {},
  collapsedSections: new Set<string>(),
  collapsedTreeDirs: new Set<string>(),
  commitScopeFiles: null,
  compareBaseRef: null,
  conflictOperation: 'unknown',
  continueAction: null,
  diffCommentCount: 0,
  displaySections: [],
  dropdownItems: [],
  entries: [],
  expandedSubmoduleKeys: new Set<string>(),
  fileFilterState: { query: '', active: false },
  fileListScrollElement: null,
  filterExpanded: false,
  filterQuery: '',
  filteredBranchEntries: [],
  getDiffCommentCount: () => 0,
  gitHistoryContextKey: REPO.key,
  gitHistoryState: { status: 'idle', items: [], hasMore: false },
  gitIdentityDisplay: null,
  handleActionInvoke: vi.fn(),
  handleBulkStage: async () => {},
  handleBulkUnstage: async () => {},
  handleCommit: vi.fn(),
  handleCompleteMerge: async () => {},
  handleContinueRebase: async () => {},
  handleContextMenu: () => {},
  handleCreatePrHeaderClick: () => {},
  handleOpenDiff: () => {},
  handleOpenFile: () => {},
  handlePrimaryClick: mocks.handlePrimaryClick,
  handleRelinkSuppressedGitHubPR: () => {},
  handleResolveConflict: async () => {},
  handleResolveConflictsWithAI: async () => {},
  handleSelect: () => {},
  handleSourceControlKeyDown: () => {},
  handleStage: async () => {},
  handleStageAllPaths: async () => {},
  handleStageAllPrimary: async () => true,
  handleStageSectionPaths: async () => {},
  handleStageWorktreeChanges: async () => {},
  handleUnstage: async () => {},
  handleUnstagePaths: async () => {},
  hasCommitMessage: true,
  hasUncommittedEntries: false,
  hostedReview: null,
  isBeforeCommit: true,
  isCheckingRecoveryAdmission: false,
  isExecutingBulk: false,
  isFolder: false,
  isRemoteOperationActive: false,
  isResolvingConflictsWithAI: false,
  isCommitting: false,
  normalizedFilter: '',
  openAllDiffs: () => {},
  openBranchAllDiffs: () => {},
  openCommitFile: () => {},
  openCommittedDiff: () => {},
  openConflictReview: () => {},
  openHistoryCommitDiff: () => {},
  openHostedReviewInChecks: () => {},
  operationStore: { getState: () => ({ draft: 'msg' }) },
  primaryAction: { kind: 'commit', disabled: false, title: 'Commit' },
  refreshActiveGitStatus: async () => {},
  refreshActiveGitStatusAfterMutation: async () => {},
  refreshBranchCompare: async () => {},
  refreshGitHistory: async () => {},
  remoteStatus: { hasUpstream: true, ahead: 0, behind: 0 },
  remoteStatusForActions: { hasUpstream: true, ahead: 0, behind: 0 },
  repositoryHuge: undefined,
  requestDiscardAllInArea: () => {},
  requestDiscardEntry: () => {},
  requestDiscardPaths: () => {},
  retryCommitScopeFiles: () => {},
  revealInExplorer: () => {},
  runCompoundCommitAction: vi.fn(),
  selectedEntries: [],
  selectedKeySet: new Set<string>(),
  selectedKeys: new Set<string>(),
  sequencerRecovery: null,
  setBaseRefDialogOpen: () => {},
  setChangeScope: () => {},
  setChangeScopeMenuOpen: () => {},
  setDiffCommentsExpanded: () => {},
  setSourceControlRoot: () => {},
  sourceControlAiActionsVisible: false,
  sourceControlViewMode: 'list',
  stageEntries: async () => {},
  statusReadError: null,
  suppressedGitHubPRState: null,
  toggleSection: () => {},
  toggleSubmodule: () => {},
  toggleTreeDir: () => {},
  unfilteredDisplaySectionsById: new Map(),
  unresolvedConflictReviewEntries: [],
  unresolvedConflicts: [],
  unstageEntries: async () => {},
  updateCommitDraft: () => {},
  visibleBranchTreeRows: [],
  visibleCreatePrHeaderAction: false,
  visibleListRowsBySection: new Map(),
  visibleTreeRowsBySection: new Map(),
  worktreePath: REPO.worktreePath
}

function ChangesShortcutHarness(): React.JSX.Element {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: MODEL_STUB is a partial panel fixture; ChangesShortcutHarness only exercises keyboard shortcut paths that read the listed fields.
  const model = useMemo(() => MODEL_STUB as unknown as Parameters<typeof useScmChangesModel>[0], [])
  const changes = useScmChangesModel(model, REPO, {
    view: {
      branch: 'main',
      markers: '',
      detached: false,
      operation: 'unknown',
      rebasing: false,
      sync: {
        action: 'sync',
        ahead: 0,
        behind: 0,
        upstreamName: 'origin/main',
        counts: '',
        blockedReason: null
      }
    },
    reachable: true,
    repoId: 'repo',
    canWrite: true,
    busyKind: null,
    runSync: () => {},
    onBranchLanded: () => {}
  })
  return (
    <div data-testid="changes-keys" onKeyDown={changes.handleSourceControlKeyDown}>
      <span data-testid="primary-state">{`${changes.primaryAction.disabled}|${changes.primaryAction.title}`}</span>
    </div>
  )
}

beforeEach(() => {
  setStore()
  mocks.mergeRuntimeGitRef.mockClear()
  mocks.rebaseRuntimeGitOntoRef.mockClear()
  mocks.revertRuntimeGit.mockClear()
  mocks.cherryPickRuntimeGit.mockClear()
  mocks.applyRuntimeGitStash.mockClear()
  mocks.fetchRuntimeGitRemote.mockClear()
  mocks.callRuntimeRpc.mockClear()
  mocks.readScmRepoStatus.mockClear()
  mocks.handlePrimaryClick.mockClear()
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('SCM write gate menus and commit shortcut', () => {
  it('blocks Commit and Branch menu writes while disconnected and allows them after reconnect', async () => {
    const branch = render(
      <ScmWriteGateProvider repo={REPO}>
        <BranchHarness />
      </ScmWriteGateProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    expect(screen.getByTestId('scm-branch-menu-merge').getAttribute('data-disabled')).not.toBeNull()
    fireEvent.click(screen.getByTestId('scm-branch-menu-merge'))
    expect(mocks.mergeRuntimeGitRef).not.toHaveBeenCalled()
    branch.unmount()

    const commit = render(
      <ScmWriteGateProvider repo={REPO}>
        <CommitHarness />
      </ScmWriteGateProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    expect(
      screen.getByTestId('scm-commit-menu-revert').getAttribute('data-disabled')
    ).not.toBeNull()
    fireEvent.click(screen.getByTestId('scm-commit-menu-revert'))
    expect(mocks.revertRuntimeGit).not.toHaveBeenCalled()
    commit.unmount()

    setHostStatus(connectedStatus())
    const connectedBranch = render(
      <ScmWriteGateProvider repo={REPO}>
        <BranchHarness />
      </ScmWriteGateProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    expect(screen.getByTestId('scm-branch-menu-merge').getAttribute('data-disabled')).toBeNull()
    fireEvent.click(screen.getByTestId('scm-branch-menu-merge'))
    await waitFor(() => expect(mocks.mergeRuntimeGitRef).toHaveBeenCalledTimes(1))
    connectedBranch.unmount()

    render(
      <ScmWriteGateProvider repo={REPO}>
        <CommitHarness />
      </ScmWriteGateProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    expect(screen.getByTestId('scm-commit-menu-revert').getAttribute('data-disabled')).toBeNull()
    fireEvent.click(screen.getByTestId('scm-commit-menu-revert'))
    await waitFor(() => expect(mocks.revertRuntimeGit).toHaveBeenCalledTimes(1))
  })

  it('blocks Remote, Stash and Tag menu writes while disconnected and runs them after reconnect', async () => {
    const remote = render(
      <ScmWriteGateProvider repo={REPO}>
        <RemoteHarness />
      </ScmWriteGateProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    expect(screen.getByTestId('scm-remote-menu-fetch').getAttribute('data-disabled')).not.toBeNull()
    fireEvent.click(screen.getByTestId('scm-remote-menu-fetch'))
    expect(mocks.fetchRuntimeGitRemote).not.toHaveBeenCalled()
    remote.unmount()

    const stash = render(
      <ScmWriteGateProvider repo={REPO}>
        <StashHarness />
      </ScmWriteGateProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    const apply = screen.getByRole('menuitem', { name: /Apply Stash/ })
    expect(apply.getAttribute('data-disabled')).not.toBeNull()
    fireEvent.click(apply)
    expect(mocks.applyRuntimeGitStash).not.toHaveBeenCalled()
    stash.unmount()

    const tag = render(
      <ScmWriteGateProvider repo={REPO}>
        <TagHarness />
      </ScmWriteGateProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    const switchTag = screen.getByRole('menuitem', { name: /Switch to Tag/ })
    expect(switchTag.getAttribute('data-disabled')).not.toBeNull()
    fireEvent.click(switchTag)
    expect(mocks.callRuntimeRpc).not.toHaveBeenCalled()
    tag.unmount()

    setHostStatus(connectedStatus())
    const connectedRemote = render(
      <ScmWriteGateProvider repo={REPO}>
        <RemoteHarness />
      </ScmWriteGateProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    expect(screen.getByTestId('scm-remote-menu-fetch').getAttribute('data-disabled')).toBeNull()
    fireEvent.click(screen.getByTestId('scm-remote-menu-fetch'))
    await waitFor(() => expect(mocks.fetchRuntimeGitRemote).toHaveBeenCalledTimes(1))
    connectedRemote.unmount()

    const connectedStash = render(
      <ScmWriteGateProvider repo={REPO}>
        <StashHarness />
      </ScmWriteGateProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    const connectedApply = screen.getByRole('menuitem', { name: /Apply Stash/ })
    expect(connectedApply.getAttribute('data-disabled')).toBeNull()
    fireEvent.click(connectedApply)
    await waitFor(() => expect(mocks.applyRuntimeGitStash).toHaveBeenCalledTimes(1))
    expect(mocks.applyRuntimeGitStash).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: REPO.worktreeId }),
      STASH.index,
      false,
      STASH.commit
    )
    connectedStash.unmount()

    render(
      <ScmWriteGateProvider repo={REPO}>
        <TagHarness />
      </ScmWriteGateProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    const connectedSwitch = screen.getByRole('menuitem', { name: /Switch to Tag/ })
    expect(connectedSwitch.getAttribute('data-disabled')).toBeNull()
    fireEvent.click(connectedSwitch)
    await waitFor(() => expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1))
    expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
      REPO.target,
      'git.checkout',
      expect.objectContaining({ branch: 'c1', detached: true }),
      expect.any(Object)
    )
  })

  it('blocks Ctrl+Enter commit while disconnected and runs the primary action after reconnect', async () => {
    setHostStatus(disconnectedStatus())
    render(
      <ScmWriteGateProvider repo={REPO}>
        <ChangesShortcutHarness />
      </ScmWriteGateProvider>
    )
    const keys = screen.getByTestId('changes-keys')
    expect(screen.getByTestId('primary-state').textContent).toContain(
      'true|The host is disconnected. Reconnect to manage repositories.'
    )
    fireEvent.keyDown(keys, { key: 'Enter', ctrlKey: true })
    expect(mocks.handlePrimaryClick).not.toHaveBeenCalled()
    expect(MODEL_STUB.handleCommit).not.toHaveBeenCalled()

    setHostStatus(connectedStatus())
    expect(screen.getByTestId('primary-state').textContent).toBe('false|Commit')
    fireEvent.keyDown(screen.getByTestId('changes-keys'), { key: 'Enter', ctrlKey: true })
    expect(mocks.handlePrimaryClick).toHaveBeenCalledTimes(1)
    expect(MODEL_STUB.handleCommit).not.toHaveBeenCalled()
  })

  it('blocks Commit and Branch writes while a folder scan root is unconfirmed and allows them once confirmed', async () => {
    setHostStatus(connectedStatus())
    const pendingRepo = { ...REPO, rootVerified: false }
    const branch = render(
      <ScmWriteGateProvider repo={pendingRepo}>
        <BranchHarness />
      </ScmWriteGateProvider>
    )
    fireEvent.contextMenu(screen.getByTestId('context-trigger'))
    expect(screen.getByTestId('scm-branch-menu-merge').getAttribute('data-disabled')).not.toBeNull()
    fireEvent.click(screen.getByTestId('scm-branch-menu-merge'))
    expect(mocks.mergeRuntimeGitRef).not.toHaveBeenCalled()
    branch.unmount()

    const shortcut = render(
      <ScmWriteGateProvider repo={pendingRepo}>
        <ChangesShortcutHarness />
      </ScmWriteGateProvider>
    )
    expect(screen.getByTestId('primary-state').textContent).toContain(
      "true|Confirming this folder's location. Repository actions are unavailable until it is confirmed."
    )
    fireEvent.keyDown(screen.getByTestId('changes-keys'), { key: 'Enter', ctrlKey: true })
    expect(mocks.handlePrimaryClick).not.toHaveBeenCalled()

    shortcut.rerender(
      <ScmWriteGateProvider repo={REPO}>
        <ChangesShortcutHarness />
      </ScmWriteGateProvider>
    )
    expect(screen.getByTestId('primary-state').textContent).toBe('false|Commit')
    fireEvent.keyDown(screen.getByTestId('changes-keys'), { key: 'Enter', ctrlKey: true })
    expect(mocks.handlePrimaryClick).toHaveBeenCalledTimes(1)
  })
})
