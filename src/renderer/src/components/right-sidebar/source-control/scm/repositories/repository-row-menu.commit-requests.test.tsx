// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { resolveScmSelection, useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { ScmRepo, ScmRepoSummary } from '../repos/scm-repo-types'
import type { ScmRepoStatusBarModel } from '../../../../status-bar/use-scm-repo-status-bar'
import type { RepositoryActions } from './use-repository-actions'
import {
  getWorktreeOperationStore,
  writeWorktreeCommitDraft
} from '../../panel/worktree-operation-store'
import { subscribeScmPaneReveal } from '../panes/scm-pane-reveal'

type CommitCall = { kind: string; draft: string }

type MockChangesModel = ReturnType<typeof makeChangesModel>

const repoModels = new Map<string, MockChangesModel>()

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn()
  }
}))

vi.mock('@/components/right-sidebar/source-control/panel/panel-ready', () => ({
  SourceControlPanelBody: () => <textarea data-testid="commit-input" />
}))

vi.mock('@/components/right-sidebar/source-control/panel/use-panel-model', () => ({
  useSourceControlPanelModel: () => ({})
}))

vi.mock('@/components/right-sidebar/source-control/panel/section-viewport-presence', () => ({
  useSectionOnScreen: () => [() => {}, true]
}))

vi.mock('@/components/right-sidebar/source-control/panel/panel-dialogs', () => ({
  SourceControlPanelDialogs: () => null
}))

vi.mock('@/components/right-sidebar/source-control/panel/commit-surface', () => ({
  SourceControlCommitSurface: () => null
}))

vi.mock('@/components/status-bar/use-scm-repo-status-bar', () => ({
  useScmRepoStatusBar: () => makeStatusBar()
}))

vi.mock('@/components/right-sidebar/source-control/sync/git-graph-open-button', () => ({
  useGitGraphSupport: () => ({ support: false })
}))

vi.mock('@/components/right-sidebar/source-control/scm/repos/use-scm-repo-reachable', () => ({
  useScmRepoReachable: () => true
}))

import {
  FOLDER_REPO_EXCLUDE_RUNTIME_CAPABILITY,
  GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_REF_ACTIONS_RUNTIME_CAPABILITY,
  GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY,
  GIT_REMOTES_RUNTIME_CAPABILITY,
  GIT_STASH_RUNTIME_CAPABILITY,
  GIT_TAGS_RUNTIME_CAPABILITY,
  GIT_TASK_FOLDER_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_WORKTREE_LIST_RUNTIME_CAPABILITY
} from '../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'

const unsupportedCapabilities = vi.hoisted(() => new Set<string>())

vi.mock('@/components/right-sidebar/source-control/folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: (_target: unknown, capability: string) =>
    !unsupportedCapabilities.has(capability)
}))

vi.mock('@/components/right-sidebar/source-control/scm/changes/use-scm-changes-model', () => ({
  useScmChangesModel: (_base: unknown, repo: ScmRepo) => {
    const model = repoModels.get(repo.key)
    if (!model) {
      throw new Error(`No mocked Changes model for ${repo.key}`)
    }
    return model
  }
}))

vi.mock('@/components/right-sidebar/source-control/scm/repositories/use-latest-stash', () => ({
  useLatestStash: () => null
}))

vi.mock(
  '@/components/right-sidebar/source-control/scm/repositories/repository-worktrees-menu',
  () => ({
    RepositoryWorktreesMenu: () => null
  })
)

vi.mock(
  '@/components/right-sidebar/source-control/scm/repositories/repository-ref-menu-items',
  () => ({
    BranchPickItems: () => null,
    RemotePickItems: () => null,
    StashPickItems: () => null,
    TagPickItems: () => null
  })
)

import { RepositoryRowMenu } from './repository-row-menu'
import { TaskFolderMemberReviewContext } from '../../panel/task-folder-member-review-context'
import { ScmChangesRepoNode } from '../changes/scm-changes-repo-node'

function makeStatusBar(): ScmRepoStatusBarModel {
  return {
    view: null,
    reachable: true,
    repoId: null,
    canWrite: true,
    busyKind: null,
    runSync: () => {},
    onBranchLanded: () => {}
  }
}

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

function makeSummary(overrides: Partial<ScmRepoSummary> = {}): ScmRepoSummary {
  return {
    branch: 'main',
    detached: false,
    head: '1111111111111111111111111111111111111111',
    ahead: 0,
    behind: 0,
    hasUpstream: true,
    changeCount: 1,
    stagedCount: 1,
    workingTreeCount: 0,
    conflictCount: 0,
    operation: 'unknown',
    readError: null,
    huge: false,
    statusKnown: true,
    ...overrides
  }
}

function makeActions(): RepositoryActions {
  return {
    busy: false,
    writable: () => true,
    remote: vi.fn(async () => {}),
    undoCommit: vi.fn(async () => {}),
    abortOperation: vi.fn(async () => {}),
    createBranch: vi.fn(async () => {}),
    renameBranch: vi.fn(async () => {}),
    addRemote: vi.fn(async () => {}),
    stash: vi.fn(async () => {}),
    applyLatestStash: vi.fn(async () => {}),
    createTag: vi.fn(async () => {}),
    exclude: vi.fn(async () => {}),
    reveal: null,
    copyPath: vi.fn(),
    removeFromParent: null,
    write: vi.fn(async () => {})
  }
}

function makeChangesModel(
  repo: ScmRepo,
  store: ReturnType<typeof getWorktreeOperationStore>,
  calls: CommitCall[]
) {
  const operationStore = {
    getState: () => store.getState()
  }
  return {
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
    activeRepoTarget: repo.target,
    worktreePath: repo.worktreePath,
    isFolder: false,
    changeScope: { kind: 'uncommitted' as const },
    changeScopeMenuOpen: false,
    branchSummary: null,
    branchEntries: [],
    entries: [],
    compareBaseRef: null,
    gitHistoryContextKey: repo.key,
    gitHistoryState: { status: 'idle' as const, items: [], hasMore: false },
    refreshGitHistory: async () => {},
    refreshBranchCompare: async () => {},
    setChangeScope: () => {},
    setChangeScopeMenuOpen: () => {},
    gitIdentityDisplay: null,
    branchLineTotal: null,
    primaryAction: { kind: 'commit' as const, disabled: false, title: 'Commit' },
    isRemoteOperationActive: false,
    diffCommentCount: 0,
    setBaseRefDialogOpen: () => {},
    setDiffCommentsExpanded: () => {},
    handleActionInvoke: (kind: string) => {
      calls.push({ kind, draft: operationStore.getState().draft })
    },
    handlePrimaryClick: () => {},
    operationStore
  }
}

function registerDefaultModels(repos: readonly ScmRepo[]): void {
  for (const repo of repos) {
    const store = getWorktreeOperationStore(repo.worktreeId, repo.executionHostId, undefined)
    writeWorktreeCommitDraft(store, '')
    repoModels.set(repo.key, makeChangesModel(repo, store, []))
  }
}

function setStoreSelection(
  repos: readonly ScmRepo[],
  selectedKeys: readonly string[],
  activeKey: string
): void {
  useScmViewStore.setState({
    scopeKey: 'test-scope',
    persistKey: null,
    repos,
    requestedSelection: selectedKeys,
    requestedActive: activeKey,
    anchorKey: null
  })
}

function selection() {
  const state = useScmViewStore.getState()
  return resolveScmSelection(state.repos, state.requestedSelection, state.requestedActive)
}

async function openCommitSubmenu(): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole('menuitem', { name: 'Commit' }))
  return vi.waitFor(() => {
    const element = document.querySelector('[data-slot="dropdown-menu-sub-content"]')
    if (!(element instanceof HTMLElement)) {
      throw new Error('Commit submenu did not open')
    }
    return element
  })
}

async function selectCommitItem(label: string): Promise<void> {
  const submenu = await openCommitSubmenu()
  const item = within(submenu).getByRole('menuitem', { name: label })
  fireEvent.click(item)
}

function repoSection(repo: ScmRepo): HTMLElement {
  const section = document.querySelector(`section[data-scm-changes-repo="${repo.key}"]`)
  if (!(section instanceof HTMLElement)) {
    throw new Error(`Missing Changes section for ${repo.key}`)
  }
  return section
}

function repoRowToggle(repo: ScmRepo): HTMLButtonElement {
  const row = within(repoSection(repo)).getByTestId('scm-changes-repo-row')
  const button = row.querySelector('button[aria-expanded]')
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Missing repo row toggle for ${repo.key}`)
  }
  return button
}

type HarnessProps = {
  menuRepo: ScmRepo
  menuSummary: ScmRepoSummary
  menuActions: RepositoryActions
  repos: readonly ScmRepo[]
}

function Harness({ menuRepo, menuSummary, menuActions, repos }: HarnessProps) {
  return (
    <TooltipProvider>
      <DropdownMenu open>
        <DropdownMenuContent>
          <RepositoryRowMenu
            repo={menuRepo}
            summary={menuSummary}
            actions={menuActions}
            status={makeStatusBar()}
            onSync={() => {}}
            submodules={null}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      {repos.map((repo) => (
        <ScmChangesRepoNode
          key={repo.key}
          repo={repo}
          single={false}
          persistKey="repository-menu-test"
          scopeMenuOpen={false}
          onRefresh={() => {}}
        />
      ))}
    </TooltipProvider>
  )
}

let revealCalls: string[] = []
let unsubscribeReveal: (() => void) | null = null
const ORIGINAL_ACTIVE_WORKSPACE_KEY = useAppStore.getState().activeWorkspaceKey
const ORIGINAL_ACTIVE_WORKTREE_ID = useAppStore.getState().activeWorktreeId

beforeEach(() => {
  repoModels.clear()
  unsupportedCapabilities.clear()
  revealCalls = []
  unsubscribeReveal = subscribeScmPaneReveal((id) => revealCalls.push(id))
  window.localStorage.clear()
  window.sessionStorage.clear()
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
  unsupportedCapabilities.clear()
  unsubscribeReveal?.()
  unsubscribeReveal = null
  cleanup()
  repoModels.clear()
  window.localStorage.clear()
  window.sessionStorage.clear()
  useScmViewStore.setState({
    scopeKey: null,
    persistKey: null,
    repos: [],
    requestedSelection: [],
    requestedActive: null,
    anchorKey: null
  })
  useAppStore.setState({
    activeWorkspaceKey: ORIGINAL_ACTIVE_WORKSPACE_KEY,
    activeWorktreeId: ORIGINAL_ACTIVE_WORKTREE_ID
  })
})

function memberReviewFor(memberRootPath: string) {
  return { memberRootPath, commit: vi.fn(), push: vi.fn(), refreshAndPush: vi.fn() }
}

describe('repository row Commit submenu', () => {
  it('adds the target repo to Changes, expands its collapsed node and focuses its input when its draft is empty', async () => {
    const activeRepo = makeRepo('active')
    const targetRepo = makeRepo('target')
    const activeStore = getWorktreeOperationStore(activeRepo.worktreeId, 'local', undefined)
    const targetStore = getWorktreeOperationStore(targetRepo.worktreeId, 'local', undefined)
    writeWorktreeCommitDraft(activeStore, 'active repo draft')
    writeWorktreeCommitDraft(targetStore, '')
    const activeCalls: CommitCall[] = []
    const targetCalls: CommitCall[] = []
    repoModels.set(activeRepo.key, makeChangesModel(activeRepo, activeStore, activeCalls))
    repoModels.set(targetRepo.key, makeChangesModel(targetRepo, targetStore, targetCalls))
    setStoreSelection([activeRepo, targetRepo], [activeRepo.key], activeRepo.key)

    render(
      <Harness
        menuRepo={targetRepo}
        menuSummary={makeSummary()}
        menuActions={makeActions()}
        repos={[activeRepo, targetRepo]}
      />
    )
    // Collapse the target node so the submenu action has to expand it again.
    fireEvent.click(repoRowToggle(targetRepo))
    expect(repoRowToggle(targetRepo).getAttribute('aria-expanded')).toBe('false')
    expect(within(repoSection(targetRepo)).queryByTestId('commit-input')).toBeNull()

    await selectCommitItem('Commit')

    await vi.waitFor(() => {
      expect(selection()).toEqual({
        selectedKeys: [activeRepo.key, targetRepo.key],
        activeKey: targetRepo.key
      })
      expect(revealCalls).toEqual(['changes'])
      expect(repoRowToggle(targetRepo).getAttribute('aria-expanded')).toBe('true')
      const input = within(repoSection(targetRepo)).getByTestId('commit-input')
      expect(document.activeElement).toBe(input)
      expect(document.activeElement).not.toBe(
        within(repoSection(activeRepo)).getByTestId('commit-input')
      )
    })
    expect(targetCalls).toEqual([])
    expect(activeCalls).toEqual([])
  })

  it.each([
    { label: 'Commit', kind: 'commit' },
    { label: 'Commit & Push', kind: 'commit_push' },
    { label: 'Commit & Sync', kind: 'commit_sync' }
  ])(
    'runs $label only on the target repo with its own latest draft, not the focused repo',
    async ({ label, kind }) => {
      const focusedRepo = makeRepo('focused')
      const targetRepo = makeRepo('target')
      const focusedStore = getWorktreeOperationStore(focusedRepo.worktreeId, 'local', undefined)
      const targetStore = getWorktreeOperationStore(targetRepo.worktreeId, 'local', undefined)
      writeWorktreeCommitDraft(focusedStore, 'focused repo draft')
      writeWorktreeCommitDraft(targetStore, 'older target draft')
      const focusedCalls: CommitCall[] = []
      const targetCalls: CommitCall[] = []
      repoModels.set(focusedRepo.key, makeChangesModel(focusedRepo, focusedStore, focusedCalls))
      repoModels.set(targetRepo.key, makeChangesModel(targetRepo, targetStore, targetCalls))
      setStoreSelection([focusedRepo, targetRepo], [focusedRepo.key], focusedRepo.key)

      render(
        <Harness
          menuRepo={targetRepo}
          menuSummary={makeSummary()}
          menuActions={makeActions()}
          repos={[focusedRepo, targetRepo]}
        />
      )
      // The runner reads the live draft when the request executes, not when the menu rendered.
      writeWorktreeCommitDraft(targetStore, 'latest target draft')

      await selectCommitItem(label)

      await vi.waitFor(() => {
        expect(targetCalls).toEqual([{ kind, draft: 'latest target draft' }])
      })
      expect(focusedCalls).toEqual([])
      expect(selection().selectedKeys).toEqual([focusedRepo.key, targetRepo.key])
      expect(selection().activeKey).toBe(targetRepo.key)
      expect(revealCalls).toEqual(['changes'])
    }
  )
})

describe('repository row Commit menu Amend, Undo and paused operation Abort', () => {
  it('commits Amend on the target repo and focuses its input, not the focused repo', async () => {
    const focusedRepo = makeRepo('focused')
    const targetRepo = makeRepo('target')
    const focusedStore = getWorktreeOperationStore(focusedRepo.worktreeId, 'local', undefined)
    const targetStore = getWorktreeOperationStore(targetRepo.worktreeId, 'local', undefined)
    writeWorktreeCommitDraft(focusedStore, 'focused repo draft')
    writeWorktreeCommitDraft(targetStore, 'target amend draft')
    const focusedCalls: CommitCall[] = []
    const targetCalls: CommitCall[] = []
    repoModels.set(focusedRepo.key, makeChangesModel(focusedRepo, focusedStore, focusedCalls))
    repoModels.set(targetRepo.key, makeChangesModel(targetRepo, targetStore, targetCalls))
    setStoreSelection([focusedRepo, targetRepo], [focusedRepo.key], focusedRepo.key)

    render(
      <Harness
        menuRepo={targetRepo}
        menuSummary={makeSummary()}
        menuActions={makeActions()}
        repos={[focusedRepo, targetRepo]}
      />
    )

    await selectCommitItem('Commit (Amend)')

    await vi.waitFor(() => {
      expect(targetCalls).toEqual([{ kind: 'commit_amend', draft: 'target amend draft' }])
      const input = within(repoSection(targetRepo)).getByTestId('commit-input')
      expect(document.activeElement).toBe(input)
    })
    expect(focusedCalls).toEqual([])
    expect(selection().selectedKeys).toEqual([focusedRepo.key, targetRepo.key])
    expect(selection().activeKey).toBe(targetRepo.key)
  })

  it.each([
    { operation: 'rebase' as const, label: 'Abort Rebase' },
    { operation: 'merge' as const, label: 'Abort Merge' }
  ])(
    'offers $label only for the paused operation and aborts the menu repo, not another repo',
    async ({ operation, label }) => {
      const focusedRepo = makeRepo('focused')
      const targetRepo = makeRepo('target')
      const focusedActions = makeActions()
      const targetActions = makeActions()
      registerDefaultModels([focusedRepo, targetRepo])
      setStoreSelection([focusedRepo, targetRepo], [focusedRepo.key], focusedRepo.key)

      render(
        <Harness
          menuRepo={targetRepo}
          menuSummary={makeSummary({ operation, changeCount: 1 })}
          menuActions={targetActions}
          repos={[focusedRepo, targetRepo]}
        />
      )

      const submenu = await openCommitSubmenu()
      const otherLabel = operation === 'rebase' ? 'Abort Merge' : 'Abort Rebase'
      expect(within(submenu).queryByRole('menuitem', { name: otherLabel })).toBeNull()
      const abortItem = within(submenu).getByRole('menuitem', { name: label })
      expect(abortItem.getAttribute('aria-disabled')).not.toBe('true')

      fireEvent.click(abortItem)

      await vi.waitFor(() => {
        expect(targetActions.abortOperation).toHaveBeenCalledWith(operation)
      })
      expect(targetActions.abortOperation).toHaveBeenCalledTimes(1)
      expect(focusedActions.abortOperation).not.toHaveBeenCalled()
    }
  )

  it('offers no Abort item while no operation is paused', async () => {
    const repo = makeRepo('solo')
    const actions = makeActions()
    registerDefaultModels([repo])
    setStoreSelection([repo], [repo.key], repo.key)

    render(
      <Harness menuRepo={repo} menuSummary={makeSummary()} menuActions={actions} repos={[repo]} />
    )

    const submenu = await openCommitSubmenu()
    expect(within(submenu).queryByRole('menuitem', { name: /Abort/ })).toBeNull()
  })

  it('passes the target repo summary to Undo Last Commit and leaves the focused repo untouched', async () => {
    const focusedRepo = makeRepo('focused')
    const targetRepo = makeRepo('target')
    const focusedActions = makeActions()
    const targetActions = makeActions()
    const targetSummary = makeSummary({ head: '2222222222222222222222222222222222222222' })
    registerDefaultModels([focusedRepo, targetRepo])
    setStoreSelection([focusedRepo, targetRepo], [focusedRepo.key], focusedRepo.key)

    render(
      <Harness
        menuRepo={targetRepo}
        menuSummary={targetSummary}
        menuActions={targetActions}
        repos={[focusedRepo, targetRepo]}
      />
    )

    await selectCommitItem('Undo Last Commit')

    await vi.waitFor(() => {
      expect(targetActions.undoCommit).toHaveBeenCalledWith(targetSummary)
    })
    expect(targetActions.undoCommit).toHaveBeenCalledTimes(1)
    expect(focusedActions.undoCommit).not.toHaveBeenCalled()
  })
})

async function openNamedSubmenu(label: string): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole('menuitem', { name: label }))
  return vi.waitFor(() => {
    const elements = document.querySelectorAll('[data-slot="dropdown-menu-sub-content"]')
    const element = Array.from(elements).at(-1)
    if (!(element instanceof HTMLElement)) {
      throw new Error(`${label} submenu did not open`)
    }
    return element
  })
}

const UPGRADE_REASON = 'Update Orca on the host to use this action.'

function renderGatedMenu(capability: string): RepositoryActions {
  unsupportedCapabilities.add(capability)
  const actions = makeActions()
  render(
    <Harness
      menuRepo={makeRepo('gated')}
      menuSummary={makeSummary()}
      menuActions={actions}
      repos={[]}
    />
  )
  return actions
}

describe('repository row capability gates disable controls and prompt upgrade', () => {
  it.each([
    {
      capability: GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
      submenu: 'Commit',
      label: 'Commit (Amend)',
      accessibleName: `Commit (Amend). ${UPGRADE_REASON}`,
      action: null
    },
    {
      capability: GIT_REF_ACTIONS_RUNTIME_CAPABILITY,
      submenu: 'Commit',
      label: 'Undo Last Commit',
      accessibleName: `Undo Last Commit. ${UPGRADE_REASON}`,
      action: 'undoCommit' as const
    },
    {
      capability: GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY,
      submenu: 'Stash',
      label: 'Stash Staged…',
      accessibleName: `Stash Staged… ${UPGRADE_REASON}`,
      action: 'stash' as const
    },
    {
      capability: GIT_REMOTES_RUNTIME_CAPABILITY,
      submenu: 'Remote',
      label: 'Add Remote…',
      accessibleName: `Add Remote… ${UPGRADE_REASON}`,
      action: 'addRemote' as const
    },
    {
      capability: GIT_STASH_RUNTIME_CAPABILITY,
      submenu: 'Stash',
      label: 'Stash…',
      accessibleName: `Stash… ${UPGRADE_REASON}`,
      action: 'stash' as const
    },
    {
      capability: GIT_TAGS_RUNTIME_CAPABILITY,
      submenu: 'Tags',
      label: 'Create Tag…',
      accessibleName: `Create Tag… ${UPGRADE_REASON}`,
      action: 'createTag' as const
    }
  ])(
    'disables $label and names $capability upgrade prompt when missing',
    async ({ capability, submenu, label, accessibleName, action }) => {
      const actions = renderGatedMenu(capability)
      const content = await openNamedSubmenu(submenu)
      const item = within(content).getByRole('menuitem', { name: accessibleName })
      expect(item.textContent).toContain(label)
      expect(item.getAttribute('aria-disabled')).toBe('true')

      fireEvent.click(item)
      if (action) {
        expect(actions[action]).not.toHaveBeenCalled()
      }
    }
  )

  it('disables a task folder member Amend on a host that amends only ordinary repositories', async () => {
    unsupportedCapabilities.add(GIT_TASK_FOLDER_COMMIT_AMEND_RUNTIME_CAPABILITY)
    const repo = makeRepo('member')
    const memberReview = memberReviewFor(repo.worktreePath)
    render(
      <TaskFolderMemberReviewContext.Provider value={memberReview}>
        <Harness
          menuRepo={repo}
          menuSummary={makeSummary()}
          menuActions={makeActions()}
          repos={[]}
        />
      </TaskFolderMemberReviewContext.Provider>
    )
    const content = await openNamedSubmenu('Commit')
    const item = within(content).getByRole('menuitem', {
      name: `Commit (Amend). ${UPGRADE_REASON}`
    })
    expect(item.getAttribute('aria-disabled')).toBe('true')
  })

  it('replaces the Worktrees menu with a disabled upgrade prompt when worktree listing is unsupported', async () => {
    renderGatedMenu(GIT_WORKTREE_LIST_RUNTIME_CAPABILITY)
    const content = await openNamedSubmenu('Worktrees')
    const item = within(content).getByRole('menuitem', { name: UPGRADE_REASON })
    expect(item.getAttribute('aria-disabled')).toBe('true')
  })

  it('hides Exclude Repository for a nested repo when host exclusion is unsupported', () => {
    renderGatedMenu(FOLDER_REPO_EXCLUDE_RUNTIME_CAPABILITY)
    expect(screen.queryByRole('menuitem', { name: /Exclude Repository/ })).toBeNull()
  })

  it('shows Exclude Repository for a nested repo when host exclusion is supported', () => {
    render(
      <Harness
        menuRepo={makeRepo('nested')}
        menuSummary={makeSummary()}
        menuActions={makeActions()}
        repos={[]}
      />
    )
    expect(screen.getByRole('menuitem', { name: /Exclude Repository/ })).toBeDefined()
  })
})
