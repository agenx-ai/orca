import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { Translate } from '@/i18n/use-translate'
import { selectWorktreeAgentActivitySummary } from '@/components/sidebar/workspace-card/activity/worktree-agent-activity-summary'
import type { GitConflictOperation } from '../../../../../../../shared/git/status/git-status-types'
import { readScmRepoStatus } from './scm-repo-status-read'
import type { ScmRepo } from './scm-repo-types'
import { scmRepoStatusTarget } from './use-scm-status-refresh'

/**
 * Why a write that moves HEAD but keeps uncommitted changes (undo, reset, merge, rebase,
 * cherry-pick, revert) must not run now: the branch switch rules without the changed-files one,
 * in words about that write rather than about switching branches.
 */
export function headMoveBlocker(
  t: Translate,
  state: {
    agentWorking: boolean
    statusKnown: boolean
    readError: string | null | undefined
    operation: GitConflictOperation
  }
): string | null {
  if (state.agentWorking) {
    return t(
      'sourceControl.views.headMove.agentWorking',
      'An agent is working in this workspace. Run this after it finishes, or close its tab if it has stopped.'
    )
  }
  if (state.readError) {
    return t(
      'sourceControl.views.headMove.statusFailed',
      "Orca couldn't read this checkout's changes. Refresh Source Control and try again."
    )
  }
  if (!state.statusKnown) {
    return t(
      'sourceControl.views.headMove.statusUnknown',
      'Read this checkout’s changes before changing its current branch.'
    )
  }
  if (state.operation !== 'unknown') {
    return t('sourceControl.views.headMove.conflict', 'Finish or abort the {{operation}} first.', {
      operation: state.operation
    })
  }
  return null
}

/** headMoveBlocker on the status shown now; menus show it, the write checks a fresh read again. */
export function useScmRepoHeadMoveBlocker(t: Translate, repo: ScmRepo): string | null {
  const id = repo.worktreeId
  const agentWorking = useAppStore(
    (state) => selectWorktreeAgentActivitySummary(state, id).hasLiveWorking
  )
  const statusKnown = useAppStoreKey('gitStatusByWorktree', (gitStatusByWorktree) =>
    Object.hasOwn(gitStatusByWorktree, id)
  )
  const readError = useAppStoreKey(
    'gitStatusReadErrorByWorktree',
    (gitStatusReadErrorByWorktree) => gitStatusReadErrorByWorktree[id] ?? null
  )
  const operation = useAppStoreKey(
    'gitConflictOperationByWorktree',
    (gitConflictOperationByWorktree) => gitConflictOperationByWorktree[id] ?? 'unknown'
  )
  return headMoveBlocker(t, { agentWorking, statusKnown, readError, operation })
}

/** Throws headMoveBlocker's reason on a status read made right before the write. */
export async function requireScmRepoHeadMovable(t: Translate, repo: ScmRepo): Promise<void> {
  await readScmRepoStatus(scmRepoStatusTarget(repo), { admissionTier: 'interactive' }).catch(
    () => {}
  )
  const state = useAppStore.getState()
  const id = repo.worktreeId
  const reason = headMoveBlocker(t, {
    agentWorking: selectWorktreeAgentActivitySummary(state, id).hasLiveWorking,
    statusKnown: Object.hasOwn(state.gitStatusByWorktree, id),
    readError: state.gitStatusReadErrorByWorktree[id] ?? null,
    operation: state.gitConflictOperationByWorktree[id] ?? 'unknown'
  })
  if (reason) {
    throw new Error(reason)
  }
}
