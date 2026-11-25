import type React from 'react'
import type { SourceControlPanelModel } from './use-panel-model'

/** Continues a paused merge or rebase; one action behind the banner, the button and Ctrl+Enter. */
export type SourceControlOperationContinue = {
  run: () => void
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
   * always shows, and a paused operation continues through `continueAction`.
   */
  changesPane?: { continueAction: SourceControlOperationContinue | null }
}
