import { isBranchNameValid } from '../../../shared/git/branch-switch-target'
import { readGitCommandFailureStderr } from '../../../shared/git/commands/git-command-failure-text'
import { stripCredentialsFromMessage } from '../../../shared/git/remotes/git-remote-error'
import { isAnyBranchReservedByWorktreeOperation } from '../../../shared/git/worktrees/git-worktree-admin'
import { parseWorktreeList } from '../../../shared/git/worktrees/git-worktree-porcelain-parser'
import type { GitRuntimeOptions } from '../command-runner/git-runtime-options'
import { gitOptionsForWorktree } from '../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../command-runner/git-exec-file'
import {
  gitRemoteFailureError,
  withGitFailureMessage
} from '../command-runner/git-failure-diagnostic'
import { runWithGitReadCacheInvalidation } from '../source-control/git-read-cache-invalidation'
import { listGitRemotes } from './remote-management'

const FULL_OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i

/** The branch on the remote, as a short name without the remote prefix (`main`, not `origin/main`). */
type RemoteBranchTarget = { remote: string; remoteBranch: string }

async function assertConfiguredRemote(
  worktreePath: string,
  remote: string,
  options: GitRuntimeOptions
): Promise<void> {
  const remotes = await withGitFailureMessage('Git could not read the remotes.', () =>
    listGitRemotes(worktreePath, options)
  )
  if (!remotes.some((entry) => entry.name === remote)) {
    throw new Error(`There is no remote named ${remote}.`)
  }
}

/** Git's exit code 1: `rev-parse --verify --quiet` found no such ref, or `--is-ancestor` said no. */
function exitedWithCodeOne(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 1
}

/** Git's `! [rejected] … (reason)` line; the last stderr line may be a ref it did update. */
function gitRefUpdateFailureError(error: unknown, fallback: string): Error {
  const rejected = (readGitCommandFailureStderr(error) ?? '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.startsWith('! '))
  return rejected
    ? new Error(stripCredentialsFromMessage(rejected))
    : gitRemoteFailureError(error, fallback)
}

function assertBranchName(name: string): void {
  if (!isBranchNameValid(name)) {
    throw new Error('Invalid branch name')
  }
}

async function readRefOid(
  worktreePath: string,
  ref: string,
  options: GitRuntimeOptions
): Promise<string | null> {
  try {
    const { stdout } = await gitExecFileAsync(
      ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`],
      gitOptionsForWorktree(worktreePath, options)
    )
    return stdout.trim() || null
  } catch (error) {
    if (exitedWithCodeOne(error)) {
      return null
    }
    throw error
  }
}

/** Unfiltered `worktree list`: a checkout still being created already owns its branch. */
async function findBranchOccupant(
  worktreePath: string,
  branch: string,
  options: GitRuntimeOptions
): Promise<string | null> {
  const { stdout } = await gitExecFileAsync(
    ['worktree', 'list', '--porcelain'],
    gitOptionsForWorktree(worktreePath, options)
  )
  // A bare repository has no checkout of its own; its linked worktrees are still listed.
  const worktrees = parseWorktreeList(stdout)
  const checkout = worktrees.find((worktree) => worktree.branch === `refs/heads/${branch}`)
  if (checkout) {
    return checkout.path
  }
  const reserving = await isAnyBranchReservedByWorktreeOperation(
    worktreePath,
    [branch],
    worktrees,
    options
  )
  return reserving ? 'a worktree that is rebasing or bisecting it' : null
}

async function isAncestor(
  worktreePath: string,
  ancestor: string,
  descendant: string,
  options: GitRuntimeOptions
): Promise<boolean> {
  try {
    await gitExecFileAsync(
      ['merge-base', '--is-ancestor', ancestor, descendant],
      gitOptionsForWorktree(worktreePath, options)
    )
    return true
  } catch (error) {
    if (exitedWithCodeOne(error)) {
      return false
    }
    throw error
  }
}

/**
 * Fetch `<remote>`'s `remoteBranch`; with `branch`, fast-forward that existing local branch to it.
 * A branch checked out, rebased or bisected in any worktree is refused.
 */
export async function fetchGitBranch(
  worktreePath: string,
  target: RemoteBranchTarget & { branch?: string },
  options: GitRuntimeOptions = {}
): Promise<void> {
  const { remote, remoteBranch, branch } = target
  assertBranchName(remoteBranch)
  if (branch !== undefined) {
    assertBranchName(branch)
  }
  await assertConfiguredRemote(worktreePath, remote, options)
  const localRef = `refs/heads/${branch}`
  const oldOid = branch === undefined ? null : await readRefOid(worktreePath, localRef, options)
  if (branch !== undefined && !oldOid) {
    throw new Error(`fatal: there is no local branch named '${branch}'`)
  }
  await withGitFailureMessage(
    `Git could not fetch ${remoteBranch} from ${remote}.`,
    () =>
      runWithGitReadCacheInvalidation(() =>
        // Only FETCH_HEAD and the remote-tracking ref move here; the local branch is updated below.
        gitExecFileAsync(
          ['fetch', remote, `refs/heads/${remoteBranch}`],
          gitOptionsForWorktree(worktreePath, options)
        )
      ),
    gitRefUpdateFailureError
  )
  if (branch === undefined || !oldOid) {
    return
  }
  await withGitFailureMessage(
    `Git could not fast-forward ${branch}.`,
    async () => {
      const newOid = await readRefOid(worktreePath, 'FETCH_HEAD', options)
      if (!newOid) {
        throw new Error(`fatal: could not read the fetched ${remote}/${remoteBranch}`)
      }
      const occupant = await findBranchOccupant(worktreePath, branch, options)
      if (occupant) {
        throw new Error(
          stripCredentialsFromMessage(
            `fatal: refusing to fetch into branch '${localRef}' checked out at '${occupant}'`
          )
        )
      }
      if (newOid === oldOid) {
        return
      }
      if (!(await isAncestor(worktreePath, oldOid, newOid, options))) {
        throw new Error(`! [rejected] ${remoteBranch} -> ${branch} (non-fast-forward)`)
      }
      // The expected old value makes this a compare-and-swap. Git run outside Orca can still check the
      // branch out between the occupancy check and this write; Git itself has the same window.
      await runWithGitReadCacheInvalidation(() =>
        gitExecFileAsync(
          [
            'update-ref',
            '-m',
            `fetch ${remote} ${remoteBranch}:${branch}: fast-forward`,
            localRef,
            newOid,
            oldOid
          ],
          gitOptionsForWorktree(worktreePath, options)
        )
      )
    },
    gitRefUpdateFailureError
  )
}

/**
 * Push one commit to `<remote>`'s existing branch `remoteBranch` (`git push <remote> <sha>:<branch>`).
 * A branch the remote-tracking refs do not know is refused rather than created; the push leases
 * the tracking OID, so a remote branch deleted or moved since the last fetch is rejected.
 */
export async function pushGitCommit(
  worktreePath: string,
  target: RemoteBranchTarget & { commitId: string },
  options: GitRuntimeOptions = {}
): Promise<void> {
  const { remote, commitId, remoteBranch } = target
  if (!FULL_OBJECT_ID.test(commitId)) {
    throw new Error('Invalid commit id')
  }
  assertBranchName(remoteBranch)
  await assertConfiguredRemote(worktreePath, remote, options)
  const tracking = `refs/remotes/${remote}/${remoteBranch}`
  const trackingOid = await readRefOid(worktreePath, tracking, options)
  if (!trackingOid) {
    throw new Error(`fatal: there is no remote branch ${remote}/${remoteBranch}`)
  }
  if (!(await isAncestor(worktreePath, trackingOid, commitId, options))) {
    throw new Error(`${commitId} is not ahead of ${remote}/${remoteBranch} (non-fast-forward)`)
  }
  // Why: the lease makes the remote side check atomic, so a branch deleted or moved since the
  // last fetch is rejected as stale instead of being recreated or overwritten.
  await withGitFailureMessage(
    `Git could not push to ${remote}/${remoteBranch}.`,
    () =>
      runWithGitReadCacheInvalidation(() =>
        gitExecFileAsync(
          [
            'push',
            '--no-follow-tags',
            `--force-with-lease=refs/heads/${remoteBranch}:${trackingOid}`,
            remote,
            `${commitId}:refs/heads/${remoteBranch}`
          ],
          gitOptionsForWorktree(worktreePath, options)
        )
      ),
    gitRefUpdateFailureError
  )
}
