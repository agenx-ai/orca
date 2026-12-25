// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { SequencerRecovery } from '../listing/use-sequencer-recovery'
import type { SourceControlOperationContinue } from './panel-props'
import type { SourceControlPanelModel } from './use-panel-model'

const ownRecovery = vi.hoisted(() => vi.fn())
vi.mock('@/i18n/i18n', () => ({
  getIntlLocale: () => 'en-US',
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('../listing/use-sequencer-recovery', () => ({ useSequencerRecovery: ownRecovery }))

import { SourceControlOperationRow } from './panel-operation-row'

afterEach(() => {
  cleanup()
  ownRecovery.mockReset()
})

function model(operation: 'merge' | 'cherry-pick'): SourceControlPanelModel {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the row reads only these fields.
  return {
    conflictOperation: operation,
    unresolvedConflictReviewEntries: [],
    isCheckingRecoveryAdmission: false,
    isResolvingConflictsWithAI: false,
    sourceControlAiActionsVisible: false,
    gitIdentityDisplay: { kind: 'branch', branchName: 'main' },
    operationRunIdentity: 'run-1',
    activeRepoTarget: { kind: 'local' },
    isAbortingOperation: false,
    isCommitting: false,
    handleCompleteMerge: vi.fn(),
    handleAbortMerge: vi.fn()
  } as unknown as SourceControlPanelModel
}

function paneContinue(
  overrides: Partial<SourceControlOperationContinue> = {}
): SourceControlOperationContinue {
  return {
    run: vi.fn(),
    label: 'Complete merge',
    disabled: false,
    busy: false,
    title: 'Complete merge',
    ...overrides
  }
}

function renderRow(
  panelModel: SourceControlPanelModel,
  pane?: {
    continueAction: SourceControlOperationContinue | null
    sequencerRecovery: SequencerRecovery | null
  }
) {
  return render(
    <TooltipProvider>
      <SourceControlOperationRow model={panelModel} worktreeId="wt" pane={pane} />
    </TooltipProvider>
  )
}

it("shows the Changes pane's Continue with its label and keeps Abort in the menu", () => {
  const panelModel = model('merge')
  const action = paneContinue()
  renderRow(panelModel, { continueAction: action, sequencerRecovery: null })
  fireEvent.click(screen.getByRole('button', { name: 'Complete merge' }))
  expect(action.run).toHaveBeenCalledOnce()
  expect(panelModel.handleCompleteMerge).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
  expect(screen.getByRole('button', { name: 'More actions' })).toBeTruthy()
})

it("draws no Continue while the pane's is blocked, but keeps Abort", () => {
  renderRow(model('merge'), {
    continueAction: paneContinue({ disabled: true }),
    sequencerRecovery: null
  })
  expect(screen.queryByRole('button', { name: 'Complete merge' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
  expect(screen.getByRole('button', { name: 'More actions' })).toBeTruthy()
})

it("runs a cherry-pick's Continue and Abort through the pane's shared recovery", () => {
  const shared: SequencerRecovery = {
    supported: true,
    reason: undefined,
    busyAction: 'abort',
    run: vi.fn()
  }
  renderRow(model('cherry-pick'), {
    continueAction: paneContinue({ label: 'Continue', busy: true }),
    sequencerRecovery: shared
  })
  // The row owns no recovery of its own, and an Abort in flight leaves nothing to continue.
  expect(ownRecovery).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
  expect(screen.getByRole('button', { name: 'More actions' }).getAttribute('aria-busy')).toBe(
    'true'
  )
})

it('keeps its own Continue outside the Changes pane', () => {
  const panelModel = model('merge')
  renderRow(panelModel)
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(panelModel.handleCompleteMerge).toHaveBeenCalledOnce()
})
