import type { GitCommitActionResult } from '../../../../../shared/git/commands/git-commit-action'
import { GIT_WRITE_RPC_RESPONSE_TIMEOUT_MS } from '../../../../../shared/git/commands/git-write-rpc-timeout'
import type { PreloadApi } from '../../../../../preload/api-types'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import {
  GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_COMMIT_AMEND_UPDATE_REQUIRED_MESSAGE
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { callRuntimeResult, getRemoteRuntimeStatus } from '../../runtime/client/web-runtime-calls'
import {
  assertActiveEnvironment,
  requireActiveEnvironment
} from '../../runtime/client/web-runtime-session'
import { toRuntimeWorktreeSelector } from '../../../runtime/rpc/targets/runtime-worktree-selector'
import { resolveRuntimeWorktreeByPath } from '../workspaces/web-runtime-worktree-catalog'
import { callGitWriteRpc } from './web-git-write-rpc'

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

export function createGitCommitActionsApi(): Pick<
  PreloadApi['git'],
  'commit' | 'createBranch' | 'cherryPick' | 'revert' | 'sequencerAbort' | 'sequencerContinue'
> {
  return {
    commit: async ({ worktreePath, message, amend }) => {
      const environmentId = requireActiveEnvironment().id
      if (amend) {
        await assertWebRuntimeGitCapability(
          GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
          GIT_COMMIT_AMEND_UPDATE_REQUIRED_MESSAGE
        )
      }
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      assertActiveEnvironment(environmentId)
      return callRuntimeResult(
        'git.commit',
        { worktree: toRuntimeWorktreeSelector(worktree.id), message, ...(amend ? { amend } : {}) },
        undefined,
        GIT_WRITE_RPC_RESPONSE_TIMEOUT_MS
      )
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
      const result = await callGitWriteRpc<GitCommitActionResult | { ok: boolean }>(
        'git.sequencerContinue',
        worktreePath,
        { operation }
      )
      return typeof result === 'object' && result !== null && 'outcome' in result
        ? result
        : undefined
    },
    sequencerAbort: async ({ worktreePath, operation, expectedRunIdentity }) => {
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      await callRuntimeResult('git.sequencerAbort', {
        worktree: toRuntimeWorktreeSelector(worktree.id),
        operation,
        ...(expectedRunIdentity ? { expectedRunIdentity } : {})
      })
    },
    cherryPick: ({ worktreePath, commitId }) =>
      callGitWriteRpc('git.cherryPick', worktreePath, { commitId }),
    revert: ({ worktreePath, commitId }) =>
      callGitWriteRpc('git.revert', worktreePath, { commitId })
  }
}
