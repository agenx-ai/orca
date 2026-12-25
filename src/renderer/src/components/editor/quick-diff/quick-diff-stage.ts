import { listingHost } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import { runtimeGitTargetCanStageContent } from '@/runtime/source-control/git/runtime-git-working-tree-client'
import type { ScmStatusReadTarget } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read'
import { isFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import type { GitBlameTarget } from '../blame/git-blame-target'
import {
  verifyGitIndexBaseline,
  writeGitIndexContent
} from '../diff/hunk-staging/git-index-content-write'

/** Whether the file's host can write part of a file to the index; older orcad can't. */
export function canStageQuickDiff(target: GitBlameTarget): Promise<boolean> {
  return runtimeGitTargetCanStageContent(target.git.target)
}

function quickDiffStatusTarget(git: GitBlameTarget['git']): ScmStatusReadTarget | null {
  const { worktreeId } = git
  if (!worktreeId) {
    return null
  }
  const { executionHostId } = listingHost(git)
  return {
    worktreeId,
    worktreePath: git.worktreePath,
    connectionId: git.connectionId ?? null,
    executionHostId,
    // A scanned repo has no catalog row to resolve its status route from.
    gitCopy: isFolderNestedGitSelector(worktreeId)
      ? {
          worktreeId,
          hostId: executionHostId,
          connectionId: git.connectionId,
          transport: git.target
        }
      : null
  }
}

/** Verifies the index still matches `expectedIndexContent`, writes `content`, and refreshes status. */
export function stageQuickDiffContent(
  target: GitBlameTarget,
  content: string,
  expectedIndexContent: string
): Promise<boolean> {
  const { git, relativePath } = target
  return writeGitIndexContent({
    git,
    statusTarget: quickDiffStatusTarget(git),
    relativePath,
    content,
    operation: 'stage',
    baseline: { mode: 'unstaged', expectedIndexContent, expectedOriginalMissing: false }
  })
}

/** Verifies the index still matches `expectedIndexContent` and stays revertable before a peek revert. */
export function verifyQuickDiffRevertBaseline(
  target: GitBlameTarget,
  expectedIndexContent: string
): Promise<boolean> {
  const { git, relativePath } = target
  return verifyGitIndexBaseline({
    git,
    statusTarget: quickDiffStatusTarget(git),
    relativePath,
    operation: 'revert',
    baseline: {
      mode: 'unstaged',
      expectedIndexContent,
      expectedOriginalMissing: false,
      requireRevertable: true
    }
  })
}
