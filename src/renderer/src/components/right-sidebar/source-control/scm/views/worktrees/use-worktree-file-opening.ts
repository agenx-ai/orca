import { useAppStore } from '@/store/index'
import type { EditorOpenTargetOptions } from '@/store/slices/editor/types/open-file'
import { listingHost } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import { detectLanguage } from '../../../../../../../../shared/editor-language/editor-language-detect'
import type { GitRefWorkingTreeChangeEntry } from '../../../../../../../../shared/git/diff/git-diff-compare-types'
import type { RefWorktreeCompareSnapshot } from '../../../../../../../../shared/editor/views/editor-tab-view-types'
import {
  shouldOpenSourceControlRowAsPreview,
  type SourceControlRowOpenEvent
} from '../../../listing/split-open'
import { useSourceControlScope } from '../../../panel/worktree-scope'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { scmRepoGitContext } from '../scm-view-repo-git'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'

export type WorktreeFileOpening = {
  /** Where a worktree file opens: this workspace's editor, read on the host that listed it. */
  options: (event: SourceControlRowOpenEvent) => EditorOpenTargetOptions
  /** `ref` ↔ the worktree's working-tree file. */
  openAgainstRef: (
    entry: Pick<GitRefWorkingTreeChangeEntry, 'path' | 'oldPath'>,
    ref: RefWorktreeCompareSnapshot,
    event: SourceControlRowOpenEvent
  ) => void
}

/** Opens files of `worktree` (any worktree of `repo`'s view) in this workspace's editor. */
export function useWorktreeFileOpening(repo: ScmRepo, worktree: ScmRepo): WorktreeFileOpening {
  const scope = useSourceControlScope()
  const { resolveSplitTargetGroupId } = useScmViewRowOpening(repo)
  const options = (event: SourceControlRowOpenEvent): EditorOpenTargetOptions => {
    const targetGroupId = resolveSplitTargetGroupId(event)
    return {
      targetGroupId,
      preview: shouldOpenSourceControlRowAsPreview(event, targetGroupId),
      // Another worktree's files open here, not in that worktree's own workspace.
      placementWorkspaceId: scope?.placementWorkspaceId ?? repo.worktreeId,
      // Read on the host that listed the worktree, whatever the store resolves its id to.
      ...listingHost(scmRepoGitContext(worktree))
    }
  }
  return {
    options,
    openAgainstRef: (entry, ref, event) =>
      useAppStore
        .getState()
        .openRefWorkingTreeFileDiff(
          worktree.worktreeId,
          worktree.worktreePath,
          { path: entry.path, oldPath: entry.oldPath },
          ref,
          detectLanguage(entry.path),
          options(event)
        )
  }
}
