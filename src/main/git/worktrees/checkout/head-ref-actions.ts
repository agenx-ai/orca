import type { GitCommitActionResult } from '../../../../shared/git/commands/git-commit-action'
import type { GitResetMode } from '../../../../shared/git/commands/git-ref-actions'
import { readGitCommandFailureStderr } from '../../../../shared/git/commands/git-command-failure-text'
import { runWithGitWorktreeOperationLock } from '../../../../shared/git/worktrees/git-worktree-operation-lock'
import {
  type GitRuntimeOptions,
  gitOptionsForWorktree
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import {
  gitFailureError,
  isLocalChangesRefusal,
  withGitFailureMessage
} from '../../command-runner/git-failure-diagnostic'
import { requireExactCommitId } from '../../refs/resolution/commit-object-ref'
import { runWithGitReadCacheInvalidation } from '../../source-control/git-read-cache-invalidation'
import { detectConflictOperation } from '../../source-control/mutations/git-conflict-operation'
import { readRebaseRunIdentity } from '../../source-control/mutations/rebase-continue'
import { withCheckoutLock } from './branch-switch'

/** HEAD moves queue behind switches/cherry-picks (checkout lock) and pull/rebase recovery (operation lock). */
export function withHeadMoveLocks<T>(
  worktreePath: string,
  options: GitRuntimeOptions,
  run: () => Promise<T>
): Promise<T> {
  return withCheckoutLock(worktreePath, () =>
    runWithGitWorktreeOperationLock(worktreePath, options.signal, run)
  )
}

async function operationInProgressMessage(
  worktreePath: string,
  options: GitRuntimeOptions
): Promise<string | null> {
  const operation =
    (await readRebaseRunIdentity(worktreePath, options)) !== null
      ? 'rebase'
      : await detectConflictOperation(worktreePath, options)
  return operation === 'unknown'
    ? null
    : `Finish or abort the ${operation} in progress before trying again.`
}

async function assertNoOperationInProgress(
  worktreePath: string,
  options: GitRuntimeOptions
): Promise<void> {
  const message = await operationInProgressMessage(worktreePath, options)
  if (message) {
    throw new Error(message)
  }
}

/** Like `reset --soft HEAD~1`, but compare-and-swap so a HEAD that moved meanwhile is never lost. */
export async function undoLastCommit(
  worktreePath: string,
  commitId: string,
  options: GitRuntimeOptions = {}
): Promise<void> {
  const execution = gitOptionsForWorktree(worktreePath, options)
  const run = (args: string[]) => gitExecFileAsync(args, execution)
  await withHeadMoveLocks(worktreePath, options, () =>
    withGitFailureMessage('Git could not undo the commit.', async () => {
      await assertNoOperationInProgress(worktreePath, options)
      const commit = await requireExactCommitId(run, commitId)
      const { stdout: head } = await run(['rev-parse', '--verify', 'HEAD'])
      if (head.trim() !== commit) {
        throw new Error(
          'Only the most recent commit can be undone. Refresh Source Control and try again.'
        )
      }
      // symbolic-ref -q exits 1 for a detached HEAD.
      const ref = await run(['symbolic-ref', '-q', 'HEAD']).then(
        ({ stdout }) => stdout.trim(),
        () => 'HEAD'
      )
      const { stdout: parents } = await run(['show', '--no-patch', '--format=%P', commit, '--'])
      const parent = parents.trim().split(/\s+/).find(Boolean)
      if (!parent && ref === 'HEAD') {
        // Deleting a detached HEAD would leave no HEAD at all, and Git would stop seeing a repository.
        throw new Error("The first commit can't be undone while HEAD is detached.")
      }
      // A root commit leaves the branch unborn with its files still staged (as VS Code does).
      await runWithGitReadCacheInvalidation(() =>
        parent
          ? run(['update-ref', '-m', `reset: moving to ${parent}`, ref, parent, commit])
          : run(['update-ref', '-d', ref, commit])
      )
    })
  )
}

export async function resetToCommit(
  worktreePath: string,
  commitId: string,
  mode: GitResetMode,
  options: GitRuntimeOptions = {}
): Promise<void> {
  const execution = gitOptionsForWorktree(worktreePath, options)
  const run = (args: string[]) => gitExecFileAsync(args, execution)
  await withHeadMoveLocks(worktreePath, options, () =>
    withGitFailureMessage('Git could not reset the branch.', async () => {
      await assertNoOperationInProgress(worktreePath, options)
      const commit = await requireExactCommitId(run, commitId)
      // Submodule checkouts keep their own work; a hard reset only moves the gitlink.
      const submodules = mode === 'hard' ? ['--no-recurse-submodules'] : []
      await runWithGitReadCacheInvalidation(() =>
        run(['reset', `--${mode}`, ...submodules, commit])
      )
    })
  )
}

async function integrateRef(
  worktreePath: string,
  operation: 'merge' | 'rebase',
  ref: string,
  options: GitRuntimeOptions
): Promise<GitCommitActionResult> {
  if (!ref || ref.startsWith('-')) {
    throw new Error('Invalid ref')
  }
  const execution = gitOptionsForWorktree(worktreePath, options)
  const run = (args: string[]) => gitExecFileAsync(args, execution)
  return withHeadMoveLocks(worktreePath, options, () =>
    withGitFailureMessage(`Git could not ${operation}.`, async () => {
      const inProgress = await operationInProgressMessage(worktreePath, options)
      if (inProgress) {
        return { outcome: 'refused', message: inProgress }
      }
      let failure: unknown
      try {
        const args =
          operation === 'merge' ? ['merge', '--commit', '--no-edit', ref] : ['rebase', ref]
        await runWithGitReadCacheInvalidation(() => run(args))
      } catch (error) {
        failure = error
      }
      // Paused on conflicts (or anything else left in progress): resolve, then continue or abort.
      if (await operationInProgressMessage(worktreePath, options)) {
        return { outcome: 'conflicted' }
      }
      if (failure !== undefined) {
        if (isLocalChangesRefusal(readGitCommandFailureStderr(failure) ?? '')) {
          return { outcome: 'refused', message: 'Commit or stash your changes, then try again.' }
        }
        throw gitFailureError(
          failure,
          `Git could not ${operation}. Check the checkout and try again.`
        )
      }
      const { stdout: head } = await run(['rev-parse', 'HEAD'])
      const { stdout: branch } = await run(['branch', '--show-current'])
      return { outcome: 'landed', commitId: head.trim(), branch: branch.trim() }
    })
  )
}

/** Merge `ref` into the current branch with Git's default message; never fetches. */
export function mergeRef(
  worktreePath: string,
  ref: string,
  options: GitRuntimeOptions = {}
): Promise<GitCommitActionResult> {
  return integrateRef(worktreePath, 'merge', ref, options)
}

/** Rebase the current branch onto `ref`; never fetches (unlike rebaseFromBase). */
export function rebaseOntoRef(
  worktreePath: string,
  ref: string,
  options: GitRuntimeOptions = {}
): Promise<GitCommitActionResult> {
  return integrateRef(worktreePath, 'rebase', ref, options)
}
