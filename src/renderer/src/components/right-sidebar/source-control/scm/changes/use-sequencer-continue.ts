import type { SourceControlPanelModel } from '../../panel/use-panel-model'
import { useSequencerRecovery, type SequencerRecovery } from '../../listing/use-sequencer-recovery'
import { runScmRepoOperation } from './scm-repo-operation-lock'

export type SequencerContinue = {
  /** Why this host can't continue it (an older host); null when it can. */
  blockedReason: string | null
  busy: boolean
  /** `canWrite` is read again after admission, right before the RPC. */
  run: (canWrite: () => boolean) => void
  /** Shared with the paused-operation row's Abort, so Continue and Abort exclude each other. */
  recovery: SequencerRecovery
}

/**
 * The paused cherry-pick's or revert's Continue for the Changes pane (the operation row's Continue,
 * the repo row's button, Ctrl+Enter); null when neither is paused.
 */
export function useSequencerContinue(
  model: SourceControlPanelModel,
  repoKey: string
): SequencerContinue | null {
  const { activeRepoTarget, activeWorktreeId, conflictOperation } = model
  const busy =
    model.isCheckingRecoveryAdmission ||
    model.isResolvingConflictsWithAI ||
    model.isAbortingOperation ||
    model.isCommitting
  const operation =
    conflictOperation === 'cherry-pick' || conflictOperation === 'revert' ? conflictOperation : null
  const recovery = useSequencerRecovery({
    worktreeId: activeWorktreeId ?? '',
    operation: operation ?? 'cherry-pick',
    disabled: operation === null || !activeRepoTarget || busy
  })
  if (operation === null || !activeWorktreeId) {
    return null
  }
  return {
    blockedReason: recovery.supported ? null : (recovery.reason ?? null),
    busy: recovery.busyAction !== null,
    run: (canWrite) => {
      void runScmRepoOperation(repoKey, async () => {
        if (canWrite()) {
          await recovery.run('continue')
        }
      })
    },
    recovery
  }
}
