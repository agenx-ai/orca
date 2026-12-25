import { translate } from '@/i18n/i18n'
import { listRuntimeGitRemotes } from '@/runtime/source-control/git/runtime-git-remote-client'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { GitCommitActionResult } from '../../../../../../../shared/git/commands/git-commit-action'
import {
  gitGraphActionMessage,
  gitGraphActionOutcome
} from '@/components/editor/git-graph/git-graph-commit-action-copy'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import type { Translate } from '@/i18n/use-translate'
import { revealScmChangesRepo } from '../changes/scm-changes-commit-requests'
import { requireScmRepoHeadMovable } from '../repos/scm-repo-head-move-blocker'
import type { ScmRepo } from '../repos/scm-repo-types'
import { scmRepoGitContext } from './scm-view-repo-git'
import { defaultPushRemote } from './scm-view-write-rules'

/**
 * The remote a push goes to: the one `unasked` names (by default origin, else the only remote),
 * else the one the user picks (null when cancelled). Throws when the repository has no remote.
 */
export async function pickScmPushRemote(
  repo: ScmRepo,
  choose: (remotes: string[]) => Promise<string | null>,
  unasked: (remotes: readonly string[]) => string | null = defaultPushRemote
): Promise<string | null> {
  const remotes = (await listRuntimeGitRemotes(scmRepoGitContext(repo), true)).map(
    (remote) => remote.name
  )
  if (remotes.length === 0) {
    throw new Error(translate('sourceControl.views.noRemote', 'Add a remote before pushing.'))
  }
  return unasked(remotes) ?? choose(remotes)
}

/** The repository a write may leave conflicted, and the workspace it ran in. */
type ScmConflictTarget = { repoKey: string; scopeKey: string | null }

/**
 * Starts a merge, rebase, cherry-pick or revert: notes the workspace (a conflict reported after a
 * switch away shows nothing), checks the HEAD-move rules on a fresh status read, and returns how
 * the result becomes the write's outcome.
 */
export async function beginScmHeadMove(
  t: Translate,
  repo: ScmRepo
): Promise<(result: GitCommitActionResult, action?: 'cherry-pick' | 'revert') => ScmOutcome> {
  const conflict = { repoKey: repo.key, scopeKey: useScmViewStore.getState().scopeKey }
  await requireScmRepoHeadMovable(t, repo)
  return (result, action) => scmIntegrationOutcome(result, conflict, action)
}

type ScmOutcome = void | { warning: string }

export function scmViewErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

/**
 * A cherry-pick, revert, merge or rebase result as a views-pane write outcome: a refusal fails
 * with Git's reason, a conflict warns and shows the repository in Changes, where it is continued
 * or aborted.
 */
function scmIntegrationOutcome(
  result: GitCommitActionResult,
  conflict: ScmConflictTarget,
  action?: 'cherry-pick' | 'revert'
): ScmOutcome {
  switch (result.outcome) {
    case 'landed':
      return undefined
    case 'refused':
      throw new Error(gitGraphActionMessage(result) ?? gitGraphActionOutcome(result, action))
    case 'conflicted':
      revealScmChangesRepo(conflict.repoKey, conflict.scopeKey)
      return { warning: gitGraphActionOutcome(result, action) }
    case 'empty':
      return { warning: gitGraphActionOutcome(result, action) }
    case 'landed-with-warning':
      return { warning: gitGraphActionMessage(result) ?? gitGraphActionOutcome(result, action) }
  }
}

/** Runs a HEAD-moving RPC; one that landed but failed a follow-up step (a hook) warns instead of failing. */
export async function scmLandedWithWarning(
  work: () => Promise<GitCommitActionResult>
): Promise<GitCommitActionResult> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof RuntimeRpcCallError) {
      const data = error.response.error.data
      if (
        data !== null &&
        typeof data === 'object' &&
        'outcome' in data &&
        data.outcome === 'landed-with-warning'
      ) {
        return { outcome: 'landed-with-warning', message: error.message }
      }
    }
    throw error
  }
}
