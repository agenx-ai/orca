import { listingHost } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import { runtimeGitTargetCanStageContent } from '@/runtime/source-control/git/runtime-git-working-tree-client'
import { isFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import type { GitBlameTarget } from '../blame/git-blame-target'
import { writeGitIndexContent } from '../diff/hunk-staging/git-index-content-write'

/** Whether the file's host can write part of a file to the index; older orcad can't. */
export function canStageQuickDiff(target: GitBlameTarget): Promise<boolean> {
  return runtimeGitTargetCanStageContent(target.git.target)
}

/** Writes `content` as the file's index entry and rereads the repo's status; false on failure. */
export function stageQuickDiffContent(target: GitBlameTarget, content: string): Promise<boolean> {
  const { git, relativePath } = target
  const { worktreeId } = git
  const { executionHostId } = listingHost(git)
  return writeGitIndexContent({
    git,
    statusTarget: worktreeId
      ? {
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
      : null,
    relativePath,
    content,
    operation: 'stage'
  })
}
