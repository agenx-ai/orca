import type { GitCommitActionResult } from '../../../../../shared/git/commands/git-commit-action'
import type { PreloadApi } from '../../../../../preload/api-types'
import type { GitSequencerOperation } from '../../../../../shared/git/commands/git-commit-action'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import {
  GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_COMMIT_AMEND_UPDATE_REQUIRED_MESSAGE,
  GIT_REBASE_CONTINUE_RUNTIME_CAPABILITY,
  GIT_REBASE_CONTINUE_UPDATE_REQUIRED_MESSAGE
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { callRuntimeResult, getRemoteRuntimeStatus } from '../../runtime/client/web-runtime-calls'
import {
  assertActiveEnvironment,
  requireActiveEnvironment
} from '../../runtime/client/web-runtime-session'
import { toRuntimeWorktreeSelector } from '../../../runtime/rpc/targets/runtime-worktree-selector'
import { resolveRuntimeWorktreeByPath } from '../workspaces/web-runtime-worktree-catalog'

/** Older hosts strip or reject newer git params, so refuse before sending instead. */
export async function assertWebRuntimeGitCapability(
  capability: RuntimeCapability,
  updateRequired: string
): Promise<void> {
  const environmentId = requireActiveEnvironment().id
  const status = await getRemoteRuntimeStatus()
  // The verdict belongs to the probed host; never send to a host switched in mid-probe.
  assertActiveEnvironment(environmentId)
  if (!status.capabilities?.includes(capability)) {
    throw new Error(updateRequired)
  }
}

async function assertSequencerOperationSupported(operation: GitSequencerOperation): Promise<void> {
  if (operation === 'rebase') {
    await assertWebRuntimeGitCapability(
      GIT_REBASE_CONTINUE_RUNTIME_CAPABILITY,
      GIT_REBASE_CONTINUE_UPDATE_REQUIRED_MESSAGE
    )
  }
}

export function createGitCommitActionsApi(): Pick<
  PreloadApi['git'],
  'commit' | 'createBranch' | 'cherryPick' | 'revert' | 'sequencerAbort' | 'sequencerContinue'
> {
  return {
    commit: async ({ worktreePath, message, amend }) => {
      if (amend) {
        await assertWebRuntimeGitCapability(
          GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
          GIT_COMMIT_AMEND_UPDATE_REQUIRED_MESSAGE
        )
      }
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      return callRuntimeResult('git.commit', {
        worktree: toRuntimeWorktreeSelector(worktree.id),
        message,
        ...(amend ? { amend } : {})
      })
    },
    createBranch: async ({ worktreePath, name, startPoint }) => {
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      return callRuntimeResult('git.createBranch', {
        worktree: toRuntimeWorktreeSelector(worktree.id),
        name,
        startPoint
      })
    },
    sequencerContinue: async ({ worktreePath, operation }) => {
      await assertSequencerOperationSupported(operation)
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      const result = await callRuntimeResult<GitCommitActionResult | { ok: boolean }>(
        'git.sequencerContinue',
        {
          worktree: toRuntimeWorktreeSelector(worktree.id),
          operation
        }
      )
      return typeof result === 'object' && result !== null && 'outcome' in result
        ? result
        : undefined
    },
    sequencerAbort: async ({ worktreePath, operation }) => {
      await assertSequencerOperationSupported(operation)
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      await callRuntimeResult('git.sequencerAbort', {
        worktree: toRuntimeWorktreeSelector(worktree.id),
        operation
      })
    },
    cherryPick: async ({ worktreePath, commitId }) => {
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      return callRuntimeResult('git.cherryPick', {
        worktree: toRuntimeWorktreeSelector(worktree.id),
        commitId
      })
    },
    revert: async ({ worktreePath, commitId }) => {
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      return callRuntimeResult('git.revert', {
        worktree: toRuntimeWorktreeSelector(worktree.id),
        commitId
      })
    }
  }
}
