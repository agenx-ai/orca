import { basename } from 'node:path'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  isLinkedWorktreeGitSelector,
  parseLinkedWorktreeGitSelector
} from '../../../shared/git/worktrees/git-linked-worktree-selector'
import type { Repo } from '../../../shared/repository/repo-types'
import { listGitWorktreeEntries } from '../../git/worktrees/catalog/git-worktree-entries'
import {
  readRepoCommonDirFromGit,
  readRepoLocation
} from '../../git/worktrees/catalog/worktree-list-reader'
import { toWslExecutionSpace } from '../../../shared/file-access/wsl-paths'
import { areWorktreePathsEqual } from '../../git/worktrees/catalog/worktree-path-comparison'
import { requireReachableFilesystemRoute } from '../../providers/execution-host-provider-dispatch'
import { assertWslUncPathRunning } from '../../wsl/filesystem/wsl-unc-access-gate'
import type { ResolvedWorktree } from './catalog/runtime-worktree-path-identity'

export type ResolvedRuntimeGitTarget = {
  worktree: ResolvedWorktree
  repo?: Repo
  executionHostId: ExecutionHostId
  localGitOptions?: { wslDistro?: string }
}

/**
 * Resolve a linked/main worktree outside a workspace root via a parent repository already open in
 * Orca. Security boundary: the target path must appear as a live non-bare, non-admin, non-prunable
 * checkout in the parent repository's `git worktree list`, and its live `--git-common-dir` must
 * still match the parent repository.
 */
async function readCheckoutTopLevel(
  checkoutPath: string,
  options: Parameters<typeof readRepoLocation>[2]
): Promise<string | undefined> {
  return (await readRepoLocation(checkoutPath, toWslExecutionSpace(checkoutPath), options))
    ?.topLevel
}

export async function resolveLinkedWorktreeGitTarget(
  selector: string,
  resolveParent: (parentSelector: string) => Promise<ResolvedRuntimeGitTarget>,
  listEntries = listGitWorktreeEntries,
  readCommonDir = readRepoCommonDirFromGit,
  readTopLevel = readCheckoutTopLevel
): Promise<ResolvedRuntimeGitTarget> {
  const parsed = parseLinkedWorktreeGitSelector(selector)
  if (!parsed || isLinkedWorktreeGitSelector(parsed.parentSelector)) {
    throw new Error('selector_not_found')
  }
  const parent = await resolveParent(parsed.parentSelector)
  requireReachableFilesystemRoute(parent.executionHostId)
  await assertWslUncPathRunning(parent.worktree.path)
  const entries = await listEntries(parent.worktree.path, parent.localGitOptions)
  const matched = entries.find(
    (entry) =>
      !entry.isBare &&
      !entry.adminDir &&
      !entry.prunable &&
      areWorktreePathsEqual(entry.path, parsed.worktreePath)
  )
  if (!matched) {
    throw new Error('selector_not_found')
  }
  await assertWslUncPathRunning(matched.path)
  const [parentCommonDir, targetCommonDir] = await Promise.all([
    readCommonDir(parent.worktree.path, parent.localGitOptions),
    readCommonDir(matched.path, parent.localGitOptions)
  ])
  if (
    !parentCommonDir ||
    !targetCommonDir ||
    !areWorktreePathsEqual(parentCommonDir, targetCommonDir)
  ) {
    throw new Error('selector_not_found')
  }
  // A registered directory that lost its `.git` resolves to an enclosing checkout of the same repo.
  const topLevel = await readTopLevel(matched.path, parent.localGitOptions)
  if (!topLevel || !areWorktreePathsEqual(topLevel, matched.path)) {
    throw new Error('selector_not_found')
  }
  const branch = matched.branch ?? ''
  return {
    ...parent,
    worktree: {
      ...parent.worktree,
      id: selector,
      path: matched.path,
      // The parent checkout's publish target belongs to its own branch.
      pushTarget: undefined,
      displayName: basename(matched.path),
      branch,
      head: matched.head,
      isBare: false,
      isMainWorktree: matched.isMainWorktree,
      parentWorktreeId: null,
      childWorktreeIds: [],
      lineage: null,
      git: {
        path: matched.path,
        head: matched.head,
        branch,
        isBare: false,
        isMainWorktree: matched.isMainWorktree
      }
    }
  }
}
