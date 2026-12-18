import { useAppStore } from '@/store/index'
import type { Translate } from '@/i18n/use-translate'
import { selectWorktreeAgentActivitySummary } from '@/components/sidebar/workspace-card/activity/worktree-agent-activity-summary'
import { branchSwitchBlocker } from '../../branches/branch-switch-blocker'
import { readScmRepoStatus } from './scm-repo-status-read'
import type { ScmRepo } from './scm-repo-types'
import { scmRepoStatusTarget } from './use-scm-status-refresh'

/**
 * Why a checkout must not move `repo`'s HEAD now, judged on a status read made right before the
 * write: the row or menu that offered it rendered earlier. The branch picker's rules; creating a
 * branch (`carriesChanges`) takes uncommitted changes along instead of being blocked by them.
 */
export async function readScmRepoSwitchBlocker(
  t: Translate,
  repo: ScmRepo,
  carriesChanges: boolean
): Promise<string | null> {
  await readScmRepoStatus(scmRepoStatusTarget(repo), { admissionTier: 'interactive' }).catch(
    () => {}
  )
  const state = useAppStore.getState()
  const id = repo.worktreeId
  const entries = state.gitStatusByWorktree[id] ?? []
  return branchSwitchBlocker(t, {
    agentWorking: selectWorktreeAgentActivitySummary(state, id).hasLiveWorking,
    statusKnown: Object.hasOwn(state.gitStatusByWorktree, id),
    readError: state.gitStatusReadErrorByWorktree[id] ?? null,
    operation: state.gitConflictOperationByWorktree[id] ?? 'unknown',
    changedCount: carriesChanges ? 0 : new Set(entries.map((entry) => entry.path)).size
  })
}

/** Throws readScmRepoSwitchBlocker's reason, for writes that report failures by message. */
export async function requireScmRepoSwitchable(
  t: Translate,
  repo: ScmRepo,
  carriesChanges: boolean
): Promise<void> {
  const reason = await readScmRepoSwitchBlocker(t, repo, carriesChanges)
  if (reason) {
    throw new Error(reason)
  }
}
