import type { GitWorktreeListEntry } from '../../../../shared/git/worktrees/git-worktree-list-entry'
import { isWorktreeCreatePreparation } from '../../../../shared/worktree/creation/create-preparation'
import { withGitFailureMessage } from '../../command-runner/git-failure-diagnostic'
import type { GitWorktreeExecOptions } from '../worktree-operation-options'
import { areWorktreePathsEqual, translateWorktreePath } from './worktree-path-comparison'
import { readRepoCommonDirFromGit } from './worktree-list-reader'
import { listWorktreeGraphSharedStrict } from './worktree-scan-cache'

/** Every registration of the repo containing `worktreePath`; Git failures reject instead of listing nothing. */
export async function listGitWorktreeEntries(
  worktreePath: string,
  options: GitWorktreeExecOptions = {}
): Promise<GitWorktreeListEntry[]> {
  const worktrees = await withGitFailureMessage('Git could not list worktrees.', () =>
    listWorktreeGraphSharedStrict(worktreePath, options)
  )
  // From a linked worktree of a `--separate-git-dir` repo Git names the main entry by its admin
  // directory; flag it so clients do not offer that directory as a checkout.
  const main = worktrees.find((worktree) => worktree.isMainWorktree && !worktree.isBare)
  const commonDir =
    main && !areWorktreePathsEqual(main.path, worktreePath)
      ? await readRepoCommonDirFromGit(worktreePath, options)
      : undefined
  const hostCommonDir = commonDir && translateWorktreePath(commonDir, worktreePath, options)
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
      isCurrent: areWorktreePathsEqual(worktree.path, worktreePath),
      ...(worktree === main && hostCommonDir && areWorktreePathsEqual(worktree.path, hostCommonDir)
        ? { adminDir: true as const }
        : {})
    }))
}
