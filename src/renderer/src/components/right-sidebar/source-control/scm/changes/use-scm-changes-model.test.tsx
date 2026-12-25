// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { ScmRepo, ScmRepoSummary } from '../repos/scm-repo-types'
import type { ScmChangesModel } from './use-scm-changes-model'

type RecoveryMock = {
  supported: boolean
  reason: string | undefined
  busyAction: 'continue' | 'abort' | null
  run: ReturnType<typeof vi.fn>
}

type CapturedModel = ScmChangesModel | null

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  let version = 0
  const state: {
    panelModel: Record<string, unknown>
    captured: CapturedModel
    summary: ScmRepoSummary
    heads: Record<string, string>
    draft: string
    draftWrites: unknown[]
    amendSupport: string
    amendCapability: string | null
    confirm: ReturnType<typeof vi.fn>
    lastCommitMessage: ReturnType<typeof vi.fn>
    recovery: RecoveryMock
    toast: {
      success: ReturnType<typeof vi.fn>
      warning: ReturnType<typeof vi.fn>
      error: ReturnType<typeof vi.fn>
      message: ReturnType<typeof vi.fn>
    }
    subscribe: (listener: () => void) => () => void
    version: () => number
    notify: () => void
  } = {
    panelModel: {},
    captured: null,
    summary: {
      branch: 'main',
      detached: false,
      head: 'head-1',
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
      statusKnown: true
    },
    heads: { wt: 'head-1' },
    draft: '',
    draftWrites: [],
    amendSupport: 'supported',
    amendCapability: null,
    confirm: vi.fn(async () => true),
    lastCommitMessage: vi.fn(),
    recovery: {
      supported: true,
      reason: undefined,
      busyAction: null,
      run: vi.fn(async () => {})
    },
    toast: {
      success: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
      message: vi.fn()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    version: () => version,
    notify: () => {
      version += 1
      for (const listener of listeners) {
        listener()
      }
    }
  }
  return state
})

function updatePanel(partial: Record<string, unknown>): void {
  Object.assign(mocks.panelModel, partial)
  mocks.notify()
}

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  getIntlLocale: () => 'en-US',
  translate: (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name] ?? ''))
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name] ?? ''))
}))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => mocks.confirm
}))
vi.mock('@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability', () => ({
  useStructuredAgentSessionHostCapabilityState: (_target: unknown, capability: string) => {
    mocks.amendCapability = capability
    return mocks.amendSupport
  }
}))
vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitHistory: mocks.lastCommitMessage
}))
vi.mock('../repos/use-scm-repo-summary', () => ({
  useScmRepoSummary: () => mocks.summary
}))
vi.mock('../repos/use-scm-repo-reachable', () => ({
  useScmRepoReachable: () => true
}))
vi.mock('../../listing/use-sequencer-recovery', () => ({
  useSequencerRecovery: () => mocks.recovery
}))
vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => ({ gitStatusHeadByWorktree: mocks.heads })
  }
}))
vi.mock('../../panel/use-panel-model', async () => {
  const { useSyncExternalStore } = await import('react')
  return {
    useSourceControlPanelModel: () => {
      useSyncExternalStore(mocks.subscribe, mocks.version)
      return mocks.panelModel
    }
  }
})
vi.mock('../../panel/panel-ready', () => ({
  SourceControlPanelBody: ({ model }: { model: ScmChangesModel }) => {
    mocks.captured = model
    return <div data-testid="panel-body-stub" />
  }
}))
vi.mock('../../panel/section-viewport-presence', () => ({
  useSectionOnScreen: () => [() => {}, true]
}))
vi.mock('../../../../status-bar/use-scm-repo-status-bar', () => ({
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
vi.mock('../../sync/git-graph-open-button', () => ({
  useGitGraphSupport: () => ({ support: true })
}))

import { ScmChangesRepoNode } from './scm-changes-repo-node'
import { TaskFolderMemberReviewContext } from '../../panel/task-folder-member-review-context'
import { SourceControlOperationRow } from '../../panel/panel-operation-row'
import { isScmRepoOperationRunning } from './scm-repo-operation-lock'

function makeRepo(key = 'local::nested:app'): ScmRepo {
  return {
    key,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: 'wt',
    worktreePath: '/repo',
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

const repo = makeRepo()

function baseModel(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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
    activeWorktreeId: repo.worktreeId,
    activeWorktreeInstanceId: 'instance-1',
    activeRepoTarget: repo.target,
    activeConnectionId: null,
    worktreePath: repo.worktreePath,
    isFolder: false,
    hasCommitMessage: false,
    changeScope: { kind: 'all' },
    changeScopeMenuOpen: false,
    branchSummary: null,
    branchEntries: [],
    entries: [],
    compareBaseRef: null,
    gitHistoryContextKey: 'history-key',
    gitHistoryState: { status: 'idle', items: [], hasMore: false },
    refreshGitHistory: vi.fn(async () => {}),
    refreshBranchCompare: vi.fn(async () => {}),
    setChangeScope: vi.fn(),
    setChangeScopeMenuOpen: vi.fn(),
    setBaseRefDialogOpen: vi.fn(),
    gitIdentityDisplay: { kind: 'branch', branchName: 'main' },
    branchLineTotal: null,
    diffCommentCount: 0,
    setDiffCommentsExpanded: vi.fn(),
    visibleCreatePrHeaderAction: false,
    suppressedGitHubPRState: null,
    hostedReview: null,
    handleCreatePrHeaderClick: vi.fn(),
    handleRelinkSuppressedGitHubPR: vi.fn(),
    primaryAction: { kind: 'commit', label: 'Commit', title: 'Commit', disabled: false },
    dropdownItems: [
      { kind: 'commit', label: 'Commit', title: 'Commit', disabled: false },
      { kind: 'commit_sync', label: 'Commit & Sync', title: 'Commit & Sync', disabled: false }
    ],
    isCommitting: false,
    isExecutingBulk: false,
    isRemoteOperationActive: false,
    isAbortingOperation: false,
    isCheckingRecoveryAdmission: false,
    isResolvingConflictsWithAI: false,
    isContinuingRebase: false,
    conflictOperation: 'unknown',
    unresolvedConflicts: [],
    unresolvedConflictReviewEntries: [],
    remoteStatus: undefined,
    remoteStatusForActions: undefined,
    baseRebaseState: { kind: 'none' },
    handleContinueRebase: vi.fn(async () => {}),
    handleCompleteMerge: vi.fn(async () => {}),
    handleCommit: vi.fn(async () => true),
    runCompoundCommitAction: vi.fn(async () => {}),
    handleStageAllPrimary: vi.fn(async () => true),
    handlePrimaryClick: vi.fn(),
    handleActionInvoke: vi.fn(),
    updateCommitDraft: (update: string | ((current: string) => string)) => {
      const next = typeof update === 'function' ? update(mocks.draft) : update
      mocks.draft = next
      mocks.draftWrites.push(update)
      updatePanel({ hasCommitMessage: next.trim().length > 0 })
    },
    confirmPendingDiscard: vi.fn(),
    cancelPendingDiscard: vi.fn(),
    operationStore: { getState: () => ({ draft: mocks.draft }) },
    ...overrides
  }
}

function reset(overrides: Record<string, unknown> = {}): void {
  mocks.captured = null
  mocks.draft = ''
  mocks.draftWrites = []
  mocks.heads = { wt: 'head-1' }
  mocks.summary = { ...mocks.summary, head: 'head-1', branch: 'main' }
  mocks.amendSupport = 'supported'
  mocks.confirm.mockReset()
  mocks.confirm.mockResolvedValue(true)
  mocks.lastCommitMessage.mockReset()
  mocks.recovery = {
    supported: true,
    reason: undefined,
    busyAction: null,
    run: vi.fn(async () => {})
  }
  mocks.toast.warning.mockClear()
  mocks.toast.error.mockClear()
  mocks.panelModel = baseModel(overrides)
  mocks.notify()
}

function renderNode(target: ScmRepo = repo): void {
  render(
    <ScmChangesRepoNode
      repo={target}
      single
      persistKey={null}
      scopeMenuOpen={false}
      onRefresh={() => {}}
    />
  )
}

function capturedModel(): ScmChangesModel {
  if (!mocks.captured) {
    throw new Error('Changes model was not rendered')
  }
  return mocks.captured
}

function dropdownKinds(model: Record<string, unknown>): string[] {
  const items = model.dropdownItems
  if (!Array.isArray(items)) {
    throw new Error('Expected dropdown items')
  }
  const kinds: string[] = []
  for (const entry of items) {
    if (typeof entry === 'object' && entry !== null && 'kind' in entry) {
      if (typeof entry.kind === 'string') {
        kinds.push(entry.kind)
      }
    }
  }
  return kinds
}

beforeEach(() => {
  reset()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function memberReviewFor(memberRootPath: string) {
  return { memberRootPath, commit: vi.fn(), push: vi.fn(), refreshAndPush: vi.fn() }
}

describe('Changes smart commit confirmation', () => {
  it('confirms staging everything, commits with the latest draft on accept, and does nothing on cancel', async () => {
    reset({
      primaryAction: { kind: 'stage', label: 'Stage', title: 'Stage', disabled: false },
      hasCommitMessage: true
    })
    mocks.draft = 'first draft'
    renderNode()
    expect(capturedModel().primaryAction).toMatchObject({ kind: 'commit', stageAll: true })
    mocks.draft = 'latest draft after typing'

    const model = capturedModel()
    act(() => {
      model.handleActionInvoke('commit')
    })
    await waitFor(() => {
      expect(model.handleCommit).toHaveBeenCalledWith('latest draft after typing', {
        skipStagedSnapshotCheck: true
      })
    })
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'There are no staged changes to commit.',
        description: 'Would you like to stage all your changes and commit them directly?',
        confirmLabel: 'Stage All and Commit',
        initialFocus: 'confirm'
      })
    )
    expect(model.handleStageAllPrimary).toHaveBeenCalledOnce()

    mocks.confirm.mockResolvedValueOnce(false)
    const pushModel = baseModel({
      primaryAction: { kind: 'stage', label: 'Stage', title: 'Stage', disabled: false },
      hasCommitMessage: true
    })
    mocks.panelModel = pushModel
    mocks.notify()
    mocks.draft = 'push draft'
    act(() => {
      capturedModel().handleActionInvoke('commit_push')
    })
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(2))
    expect(pushModel.handleStageAllPrimary).not.toHaveBeenCalled()
    expect(pushModel.runCompoundCommitAction).not.toHaveBeenCalled()
  })

  it('stages everything and runs the compound push action after confirmation', async () => {
    reset({
      primaryAction: { kind: 'stage', label: 'Stage', title: 'Stage', disabled: false },
      hasCommitMessage: true
    })
    mocks.draft = 'push me'
    renderNode()
    const model = capturedModel()

    act(() => {
      model.handleActionInvoke('commit_push')
    })
    await waitFor(() => {
      expect(model.runCompoundCommitAction).toHaveBeenCalledWith('push', {
        skipStagedSnapshotCheck: true
      })
    })
    expect(model.handleStageAllPrimary).toHaveBeenCalledOnce()
    expect(model.handleCommit).not.toHaveBeenCalled()
  })
})

describe('Paused merge, rebase, cherry-pick and revert operations', () => {
  it.each(['merge', 'rebase', 'cherry-pick', 'revert'] as const)(
    'shows one %s Continue button and runs the same action from Ctrl+Enter',
    async (operation) => {
      reset({
        conflictOperation: operation,
        primaryAction: { kind: 'commit', label: 'Commit', title: 'Commit', disabled: false },
        baseRebaseState: {
          kind: 'rebase_paused',
          unresolvedCount: 0,
          continueState: 'ready',
          inspectFailureMessage: null
        },
        operationRunIdentity: 'run-1'
      })
      renderNode()
      const model = capturedModel()
      expect(model.continueAction).not.toBeNull()
      if (operation === 'cherry-pick' || operation === 'revert') {
        expect(model.sequencerRecovery).toBe(mocks.recovery)
      }
      expect(model.primaryAction).toMatchObject({
        continueOperation: true,
        disabled: false
      })

      render(
        <TooltipProvider>
          <SourceControlOperationRow
            model={model}
            worktreeId="wt"
            pane={{
              continueAction: model.continueAction,
              sequencerRecovery: model.sequencerRecovery
            }}
          />
          <button
            type="button"
            onKeyDown={(event) => {
              const handler = model.handleSourceControlKeyDown
              if (typeof handler === 'function') {
                // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the button keydown event has the DOM fields the shortcut reads; currentTarget is never accessed.
                handler(event as unknown as Parameters<typeof handler>[0])
              }
            }}
          >
            shortcut target
          </button>
        </TooltipProvider>
      )

      if (operation === 'merge') {
        expect(screen.getAllByRole('button', { name: 'Complete merge' })).toHaveLength(1)
        expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
      } else {
        expect(screen.getAllByRole('button', { name: 'Continue' })).toHaveLength(1)
        expect(screen.queryByRole('button', { name: 'Complete merge' })).toBeNull()
      }
      const before = mocks.recovery.run.mock.calls.length
      fireEvent.keyDown(screen.getByRole('button', { name: 'shortcut target' }), {
        key: 'Enter',
        ctrlKey: true
      })
      await waitFor(() => {
        if (operation === 'merge') {
          expect(model.handleCompleteMerge).toHaveBeenCalledOnce()
        } else if (operation === 'rebase') {
          expect(model.handleContinueRebase).toHaveBeenCalledOnce()
        } else {
          expect(mocks.recovery.run).toHaveBeenCalledWith('continue')
          expect(mocks.recovery.run.mock.calls.length).toBe(before + 1)
        }
      })
    }
  )

  it('keeps Continue and Ctrl+Enter mutually exclusive while a read-locked operation is pending', async () => {
    const pending = Promise.withResolvers<void>()
    const lockRepo = makeRepo('local::nested:app-lock')
    reset({
      conflictOperation: 'cherry-pick',
      primaryAction: { kind: 'commit', label: 'Commit', title: 'Commit', disabled: false },
      operationRunIdentity: 'run-1'
    })
    mocks.recovery.run = vi.fn(() => pending.promise)
    renderNode(lockRepo)
    const model = capturedModel()
    render(
      <TooltipProvider>
        <button
          type="button"
          onKeyDown={(event) => {
            const handler = model.handleSourceControlKeyDown
            if (typeof handler === 'function') {
              // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the button keydown event has the DOM fields the shortcut reads; currentTarget is never accessed.
              handler(event as unknown as Parameters<typeof handler>[0])
            }
          }}
        >
          shortcut target
        </button>
      </TooltipProvider>
    )

    act(() => {
      model.handlePrimaryClick()
      fireEvent.keyDown(screen.getByRole('button', { name: 'shortcut target' }), {
        key: 'Enter',
        ctrlKey: true
      })
      model.handlePrimaryClick()
    })
    expect(mocks.recovery.run).toHaveBeenCalledTimes(1)
    expect(isScmRepoOperationRunning(lockRepo.key)).toBe(true)

    await act(async () => {
      pending.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    await waitFor(() => expect(isScmRepoOperationRunning(lockRepo.key)).toBe(false))
    act(() => {
      model.handlePrimaryClick()
    })
    await waitFor(() => expect(mocks.recovery.run).toHaveBeenCalledTimes(2))
  })
})

describe('Amend from the commit menu', () => {
  it('offers Amend from the dropdown and prefills an empty draft asynchronously without overwriting typing', async () => {
    reset({
      primaryAction: { kind: 'commit', label: 'Commit', title: 'Commit', disabled: false },
      hasCommitMessage: false
    })
    const history = Promise.withResolvers<{ items: { message: string }[] }>()
    mocks.lastCommitMessage.mockReturnValueOnce(history.promise)
    renderNode()
    expect(dropdownKinds(capturedModel())).toContain('commit_amend')
    const firstModel = capturedModel()
    act(() => {
      firstModel.handleActionInvoke('commit_amend')
    })
    await waitFor(() => expect(mocks.lastCommitMessage).toHaveBeenCalledOnce())
    expect(mocks.lastCommitMessage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ limit: 1 })
    )
    expect(mocks.draft).toBe('')
    await act(async () => {
      history.resolve({ items: [{ message: 'Previous subject\n\nBody text' }] })
      await Promise.resolve()
      await Promise.resolve()
    })
    await waitFor(() => expect(mocks.draft).toBe('Previous subject\n\nBody text'))
    await waitFor(() => {
      expect(mocks.captured?.primaryAction).toMatchObject({
        amend: true,
        label: 'Commit (Amend)'
      })
    })

    cleanup()
    const second = Promise.withResolvers<{ items: { message: string }[] }>()
    mocks.lastCommitMessage.mockReturnValueOnce(second.promise)
    mocks.draft = ''
    updatePanel({ hasCommitMessage: false })
    renderNode()
    const writesBefore = mocks.draftWrites.length
    const secondModel = capturedModel()
    act(() => {
      secondModel.handleActionInvoke('commit_amend')
    })
    await waitFor(() => expect(mocks.lastCommitMessage).toHaveBeenCalledTimes(2))
    mocks.draft = 'typed while reading'
    updatePanel({ hasCommitMessage: true })
    await act(async () => {
      second.resolve({ items: [{ message: 'Old message' }] })
      await Promise.resolve()
      await Promise.resolve()
    })
    await waitFor(() => expect(mocks.draftWrites.length).toBeGreaterThan(writesBefore))
    expect(mocks.draft).toBe('typed while reading')
  })

  it('replaces the last commit from the amend primary button and cancels with a warning when HEAD moves', async () => {
    reset({
      primaryAction: { kind: 'commit', label: 'Commit', title: 'Commit', disabled: false },
      hasCommitMessage: true
    })
    mocks.draft = 'kept message'
    mocks.summary = { ...mocks.summary, head: 'head-1', branch: 'main' }
    mocks.heads = { wt: 'head-1' }
    renderNode()
    const model = capturedModel()
    act(() => {
      model.handleActionInvoke('commit_amend')
    })
    await waitFor(() => expect(mocks.captured?.primaryAction).toMatchObject({ amend: true }))
    act(() => {
      capturedModel().handlePrimaryClick()
    })
    await waitFor(() => {
      expect(model.handleCommit).toHaveBeenCalledWith('kept message', { amend: true })
    })

    act(() => {
      mocks.summary = { ...mocks.summary, head: 'head-2' }
      mocks.notify()
    })
    await waitFor(() => {
      expect(mocks.toast.warning).toHaveBeenCalledWith(
        'The last commit changed, so Amend was cancelled. Your message is kept.'
      )
    })
    expect(mocks.captured?.primaryAction).not.toMatchObject({ amend: true })
    expect(mocks.draft).toBe('kept message')
  })

  it('does not offer Amend on an older host without the capability', () => {
    reset({
      primaryAction: { kind: 'commit', label: 'Commit', title: 'Commit', disabled: false },
      hasCommitMessage: true
    })
    mocks.amendSupport = 'unsupported'
    renderNode()
    const kinds = dropdownKinds(capturedModel())
    expect(kinds).toContain('commit')
    expect(kinds).not.toContain('commit_amend')
    expect(mocks.amendCapability).toBe('git.commit.amend.v1')
  })

  it('disables a task folder member Amend with an upgrade prompt on a host without member amend', () => {
    reset({
      primaryAction: { kind: 'commit', label: 'Commit', title: 'Commit', disabled: false },
      hasCommitMessage: true
    })
    mocks.amendSupport = 'unsupported'
    const memberReview = memberReviewFor(repo.worktreePath)
    render(
      <TaskFolderMemberReviewContext.Provider value={memberReview}>
        <ScmChangesRepoNode
          repo={repo}
          single
          persistKey={null}
          scopeMenuOpen={false}
          onRefresh={() => {}}
        />
      </TaskFolderMemberReviewContext.Provider>
    )

    expect(mocks.amendCapability).toBe('git.taskFolderCommitMember.amend.v1')
    expect(
      capturedModel().dropdownItems.find((entry) => entry.kind === 'commit_amend')
    ).toMatchObject({ disabled: true, title: 'Update Orca on the host to use this action.' })
  })
})
