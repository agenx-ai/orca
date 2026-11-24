import type { GitWorktreeListEntry } from '../../../../shared/git/worktrees/git-worktree-list-entry'
import { isWorktreeCreatePreparation } from '../../../../shared/worktree/creation/create-preparation'
import { withGitFailureMessage } from '../../command-runner/git-failure-diagnostic'
import type { GitWorktreeExecOptions } from '../worktree-operation-options'
import { areWorktreePathsEqual } from './worktree-path-comparison'
import { listWorktreeGraphSharedStrict } from './worktree-scan-cache'

/** Every registration of the repo containing `worktreePath`; Git failures reject instead of listing nothing. */
export async function listGitWorktreeEntries(
  worktreePath: string,
  options: GitWorktreeExecOptions = {}
): Promise<GitWorktreeListEntry[]> {
  const worktrees = await withGitFailureMessage('Git could not list worktrees.', () =>
    listWorktreeGraphSharedStrict(worktreePath, options)
  )
  return worktrees
    .filter((worktree) => !isWorktreeCreatePreparation(worktree))
    .map((worktree) => ({
      path: worktree.path,
      head: worktree.head,
      branch: worktree.branch || null,
      detached: !worktree.isBare && !worktree.branch,
      isBare: worktree.isBare,
      isMainWorktree: worktree.isMainWorktree,
      locked: worktree.locked === true,
      ...(worktree.lockReason ? { lockReason: worktree.lockReason } : {}),
      prunable: worktree.prunable === true,
      ...(worktree.prunableReason ? { prunableReason: worktree.prunableReason } : {}),
      isCurrent: areWorktreePathsEqual(worktree.path, worktreePath)
    }))
}
