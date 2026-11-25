import { useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { sequencerContinueRuntimeGit } from '@/runtime/source-control/git/runtime-git-commit-actions-client'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { GIT_REBASE_CONTINUE_RUNTIME_CAPABILITY } from '../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { SourceControlPanelModel } from '../../panel/use-panel-model'
import { requireGitOwnerTarget } from '../../sync/worktree-git-owner-target'
import { runScmRepoOperation } from './scm-repo-operation-lock'

export type RebaseContinue = {
  supported: boolean
  busy: boolean
  /** `canWrite` is read again after admission, right before the RPC. */
  run: (canWrite: () => boolean) => void
}

const failedCopy = (): string =>
  translate('sourceControl.changes.rebaseContinueFailed', 'Could not continue the rebase.')

async function continueRebase(context: RuntimeGitContext): Promise<void> {
  try {
    const result = await sequencerContinueRuntimeGit(context, 'rebase')
    if (result?.outcome === 'conflicted') {
      toast.warning(
        translate(
          'sourceControl.changes.rebaseStillConflicted',
          'Still in conflict. Resolve the conflicts, stage them, then continue the rebase.'
        )
      )
    } else if (result?.outcome === 'refused') {
      toast.error(result.message ?? failedCopy())
    }
  } catch (error) {
    toast.error(extractIpcErrorMessage(error, failedCopy()))
  }
}

/** `git rebase --continue` for a paused rebase; null when no rebase is paused. */
export function useRebaseContinue(
  model: SourceControlPanelModel,
  repoKey: string
): RebaseContinue | null {
  const {
    activeConnectionId,
    activeRepoTarget,
    activeWorktreeId,
    conflictOperation,
    worktreePath
  } = model
  const support = useStructuredAgentSessionHostCapabilityState(
    conflictOperation === 'rebase' ? activeRepoTarget : null,
    GIT_REBASE_CONTINUE_RUNTIME_CAPABILITY
  )
  const [busyKey, setBusyKey] = useState<string | null>(null)
  if (conflictOperation !== 'rebase' || !activeWorktreeId || !worktreePath) {
    return null
  }
  const run = (canWrite: () => boolean): void => {
    if (support !== 'supported') {
      return
    }
    const context = {
      target: requireGitOwnerTarget(activeRepoTarget),
      worktreeId: activeWorktreeId,
      worktreePath,
      connectionId: activeConnectionId ?? undefined
    }
    setBusyKey(repoKey)
    void runScmRepoOperation(repoKey, async () => {
      if (canWrite()) {
        await continueRebase(context)
      }
    }).then(() => {
      setBusyKey(null)
      void model.refreshActiveGitStatusAfterMutation()
    })
  }
  return { supported: support === 'supported', busy: busyKey === repoKey, run }
}
