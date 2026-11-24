import { isBranchNameValid } from '../../../../shared/git/branch-switch-target'
import {
  gitOptionsForWorktree,
  type GitRuntimeOptions
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { withGitFailureMessage } from '../../command-runner/git-failure-diagnostic'
import { withRepoRefMaintenancePaused } from '../../refs/maintenance/local-repo-ref-maintenance'
import { runWithGitReadCacheInvalidation } from '../../source-control/git-read-cache-invalidation'
import { validateNewBranchName } from './branch-switch-target'
import { withHeadMoveLocks } from './head-ref-actions'

function assertBranchName(name: string): void {
  if (!isBranchNameValid(name)) {
    throw new Error('This branch name is invalid. Choose a different name.')
  }
}

/** `-d` refuses unmerged branches like Git; `force` uses `-D`. */
export async function deleteLocalBranch(
  worktreePath: string,
  name: string,
  force: boolean,
  options: GitRuntimeOptions = {}
): Promise<void> {
  assertBranchName(name)
  await withHeadMoveLocks(worktreePath, options, () =>
    withGitFailureMessage(`Git could not delete the branch ${name}.`, () =>
      // Wait out packed-refs rewrites instead of failing on packed-refs.lock.
      withRepoRefMaintenancePaused('branch-delete', () =>
        runWithGitReadCacheInvalidation(() =>
          gitExecFileAsync(
            ['branch', force ? '-D' : '-d', '--', name],
            gitOptionsForWorktree(worktreePath, options)
          )
        )
      )
    )
  )
}

/** Any local branch, not only the current one; reports whether it was the checked-out branch. */
export async function renameLocalBranch(
  worktreePath: string,
  name: string,
  newName: string,
  options: GitRuntimeOptions = {}
): Promise<{ renamedCurrent: boolean }> {
  assertBranchName(name)
  await validateNewBranchName(worktreePath, newName, options)
  const execution = gitOptionsForWorktree(worktreePath, options)
  return withHeadMoveLocks(worktreePath, options, () =>
    withGitFailureMessage(`Git could not rename the branch ${name}.`, async () => {
      const { stdout: current } = await gitExecFileAsync(['branch', '--show-current'], execution)
      await withRepoRefMaintenancePaused('branch-rename', () =>
        runWithGitReadCacheInvalidation(() =>
          gitExecFileAsync(['branch', '-m', '--', name, newName], execution)
        )
      )
      return { renamedCurrent: current.trim() === name }
    })
  )
}
