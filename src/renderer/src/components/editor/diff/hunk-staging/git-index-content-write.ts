import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { basename } from '@/lib/path'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import {
  stageRuntimeGitContent,
  unstageRuntimeGitPath
} from '@/runtime/source-control/git/runtime-git-working-tree-client'
import {
  readScmRepoStatus,
  type ScmStatusReadTarget
} from '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read'
import { showSourceControlEntryFailureToast } from '@/components/right-sidebar/source-control/commit/source-control-entry-failure-toast'
import { gitIndexEntry, notifyEditorGitIndexChange } from './git-index-change-event'
import { normalizeRuntimePathForComparison } from '../../../../../../shared/file-access/cross-platform-path'
import { GIT_STAGE_CONTENT_FILTERED_MESSAGE } from '../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'

/** Index entries being written by any diff editor or quick diff, by host, repo root and path. */
const writesInFlight = new Set<string>()

function writeKey(git: RuntimeGitContext, relativePath: string): string {
  const entry = gitIndexEntry(git, relativePath)
  return JSON.stringify([
    entry.executionHostId,
    normalizeRuntimePathForComparison(entry.worktreePath),
    entry.relativePath
  ])
}

/** Whether a write of the path's index entry is in flight; a snapshot taken now may be stale. */
export function isGitIndexWriteInFlight(git: RuntimeGitContext, relativePath: string): boolean {
  return writesInFlight.has(writeKey(git, relativePath))
}

/**
 * Writes `content` as the path's index entry (partial stage or unstage), reports a failure, and on
 * success rereads the repo's status and tells open diffs of the path to reread their index side.
 * Ignored (false) while another write of the entry is in flight: `content` came from the old index.
 */
export async function writeGitIndexContent(args: {
  git: RuntimeGitContext
  statusTarget: ScmStatusReadTarget | null
  relativePath: string
  content: string
  operation: 'stage' | 'unstage'
  /** Reset the path's index entry to HEAD (removing new files) instead of hashing an empty blob. */
  unstagePath?: boolean
}): Promise<boolean> {
  const { git, relativePath } = args
  const key = writeKey(git, relativePath)
  if (writesInFlight.has(key)) {
    return false
  }
  writesInFlight.add(key)
  try {
    return await writeIndexEntry(args)
  } finally {
    writesInFlight.delete(key)
  }
}

async function writeIndexEntry(args: Parameters<typeof writeGitIndexContent>[0]): Promise<boolean> {
  const { git, statusTarget, relativePath, content, operation, unstagePath } = args
  try {
    await (unstagePath
      ? unstageRuntimeGitPath(git, relativePath)
      : stageRuntimeGitContent(git, relativePath, content))
  } catch (error) {
    console.error(`[HunkStaging] ${operation} failed`, error)
    if (error instanceof Error && error.message.includes(GIT_STAGE_CONTENT_FILTERED_MESSAGE)) {
      toast.error(translate('editor.hunkStaging.filtered', GIT_STAGE_CONTENT_FILTERED_MESSAGE))
    } else {
      showSourceControlEntryFailureToast({
        operation,
        filePath: relativePath,
        error,
        worktreeId: git.worktreeId ?? null,
        worktreeName: basename(git.worktreePath)
      })
    }
    return false
  }
  notifyEditorGitIndexChange(gitIndexEntry(git, relativePath))
  if (statusTarget) {
    void readScmRepoStatus(statusTarget, { admissionTier: 'interactive' }).catch((error: unknown) =>
      console.warn('[HunkStaging] post-mutation git status refresh failed', error)
    )
  }
  return true
}
