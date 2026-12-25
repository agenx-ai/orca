import type { SourceControlPanelModel } from '../../panel/use-panel-model'
import { runScmRepoOperation } from './scm-repo-operation-lock'

export type RebaseContinue = {
  /** The paused step was read and Git can continue it. */
  ready: boolean
  busy: boolean
  /** `canWrite` is read again after admission, right before the RPC. */
  run: (canWrite: () => boolean) => void
}

/**
 * The panel's own `git rebase --continue` (the paused-operation row's Continue) for the Changes
 * button and Ctrl+Enter; null when no rebase is paused.
 */
export function useRebaseContinue(
  model: SourceControlPanelModel,
  repoKey: string
): RebaseContinue | null {
  const { activeWorktreeId, baseRebaseState, conflictOperation, worktreePath } = model
  if (conflictOperation !== 'rebase' || !activeWorktreeId || !worktreePath) {
    return null
  }
  const run = (canWrite: () => boolean): void => {
    void runScmRepoOperation(repoKey, async () => {
      if (canWrite()) {
        await model.handleContinueRebase()
      }
    })
  }
  return {
    ready: baseRebaseState.kind === 'rebase_paused' && baseRebaseState.continueState === 'ready',
    busy: model.isContinuingRebase,
    run
  }
}
