// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { SourceControlPanelModel } from './use-panel-model'
import type { SourceControlOperationContinue } from './panel-props'
import { SourceControlOperationRow } from './panel-operation-row'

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
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback,
  getIntlLocale: () => 'en-US'
}))
vi.mock('../listing/use-sequencer-recovery', () => ({
  useSequencerRecovery: () => ({
    supported: true,
    reason: undefined,
    busyAction: null,
    run: vi.fn()
  })
}))

afterEach(cleanup)

function makeRebaseModel(): {
  model: SourceControlPanelModel
  continueRebase: ReturnType<typeof vi.fn>
  completeMerge: ReturnType<typeof vi.fn>
} {
  const continueRebase = vi.fn(async () => {})
  const completeMerge = vi.fn(async () => {})
  const model = {
    conflictOperation: 'rebase',
    unresolvedConflictReviewEntries: [],
    isCheckingRecoveryAdmission: false,
    isResolvingConflictsWithAI: false,
    sourceControlAiActionsVisible: false,
    gitIdentityDisplay: { kind: 'branch', branchName: 'feature' },
    operationRunIdentity: 'run-1',
    activeRepoTarget: { kind: 'local' },
    activeWorktreeInstanceId: null,
    activeConnectionId: null,
    activeGitStatusHead: 'head-1',
    isAbortingOperation: false,
    isContinuingRebase: false,
    isRetryingRebaseInspect: false,
    baseRebaseState: {
      kind: 'rebase_paused',
      unresolvedCount: 0,
      continueState: 'ready',
      inspectFailureMessage: null
    },
    rebaseStop: { token: { head: 'head-1', step: '1', incarnation: 'run-1' }, branch: 'feature' },
    isCommitting: false,
    handleContinueRebase: continueRebase,
    handleCompleteMerge: completeMerge,
    handleAbortRebase: vi.fn(async () => {}),
    handleAbortMerge: vi.fn(async () => {}),
    handleAbortOperation: vi.fn(async () => {}),
    handleRetryRebaseInspect: vi.fn()
  }
  return {
    // @ts-expect-error -- the operation row reads only these panel fields.
    model,
    continueRebase,
    completeMerge
  }
}

function renderRow(
  model: SourceControlPanelModel,
  continueAction?: SourceControlOperationContinue
): void {
  render(
    <TooltipProvider>
      <SourceControlOperationRow
        model={model}
        worktreeId="wt-rebase"
        pane={continueAction ? { continueAction, sequencerRecovery: null } : undefined}
      />
    </TooltipProvider>
  )
}

it('renders a stopped rebase as rebasing, labels Abort rebase and continues through handleContinueRebase without completing a merge', async () => {
  const { model, continueRebase, completeMerge } = makeRebaseModel()
  renderRow(model)

  expect(screen.getByText('Rebasing')).toBeTruthy()
  expect(screen.getByText('feature')).toBeTruthy()
  expect(screen.queryByText('Merging')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Complete merge' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(continueRebase).toHaveBeenCalledOnce()
  expect(completeMerge).not.toHaveBeenCalled()

  const more = screen.getByRole('button', { name: 'More actions' })
  fireEvent.pointerDown(more, { button: 0, pointerType: 'mouse' })
  fireEvent.click(more)
  expect(await screen.findByRole('menuitem', { name: 'Abort rebase' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: 'Abort merge' })).toBeNull()
})

it('dispatches the pane Continue action for a rebase and never calls Complete merge', () => {
  const { model, continueRebase, completeMerge } = makeRebaseModel()
  const paneRun = vi.fn()
  renderRow(model, {
    run: paneRun,
    label: 'Continue',
    disabled: false,
    busy: false,
    title: 'Continue the rebase'
  })

  expect(screen.getByText('Rebasing')).toBeTruthy()
  const buttons = screen.getAllByRole('button', { name: 'Continue' })
  expect(buttons).toHaveLength(1)
  fireEvent.click(buttons[0])

  expect(paneRun).toHaveBeenCalledOnce()
  expect(continueRebase).not.toHaveBeenCalled()
  expect(completeMerge).not.toHaveBeenCalled()
})
