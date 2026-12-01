import type React from 'react'
import type { SourceControlPanelModel } from './use-panel-model'
import type { SequencerRecovery } from '../listing/use-sequencer-recovery'

/** Continues the paused operation: the operation row's Continue, the repo row's button, Ctrl+Enter. */
export type SourceControlOperationContinue = {
  run: () => void
  /** "Continue", or "Complete merge" for a merge. */
  label: string
  disabled: boolean
  busy: boolean
  title: string
}

export type SourceControlPanelReadyProps = {
  activeRepo: NonNullable<SourceControlPanelModel['activeRepo']>
  activeWorktree: NonNullable<SourceControlPanelModel['activeWorktree']>
  currentWorktreeId: string
  model: SourceControlPanelModel
  worktreePath: string
  /** Heads the committed-changes area in hosts without the toolbar's branch context row. */
  branchContext?: React.ReactNode
  /**
   * Set by the SCM Changes pane: no docked history (the SCM views own it), the commit input
   * always shows, and the paused-operation row continues through `continueAction`; a paused
   * cherry-pick or revert's Continue and Abort share `sequencerRecovery`, so one waits for the other.
   */
  changesPane?: {
    continueAction: SourceControlOperationContinue | null
    sequencerRecovery: SequencerRecovery | null
  }
}
