import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { basename } from '@/lib/path'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { getRuntimeGitDiff } from '@/runtime/source-control/git/runtime-git-diff-client'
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
import type { GitDiffResult } from '../../../../../../shared/git/diff/git-diff-compare-types'
import { GIT_STAGE_CONTENT_FILTERED_MESSAGE } from '../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'

export type GitIndexBaselineExpectation =
  | {
      mode: 'unstaged'
      /** Exact index text this partial action was computed from. */
      expectedIndexContent: string
      /** Proven absence of the index entry (distinct from a tracked empty blob). */
      expectedOriginalMissing?: boolean
      /** Revert writes index text into the buffer, so a failed checkout filter invalidates it. */
      requireRevertable?: boolean
    }
  | {
      mode: 'staged'
      /** Exact index text this partial unstage was computed from. */
      expectedIndexContent: string
      /** Exact HEAD text on a staged diff; catches commits/amends moving HEAD under the tab. */
      expectedHeadContent?: string
      /** Proven absence of the HEAD entry (distinct from a committed empty blob). */
      expectedOriginalMissing?: boolean
      oldPath?: string
    }

/** Whether a freshly read diff still has the exact baseline text and existence the caller computed against. */
export function doesGitDiffMatchIndexBaseline(
  current: GitDiffResult,
  baseline: GitIndexBaselineExpectation
): boolean {
  if (current.kind !== 'text' || current.largeDiffRenderLimit?.limited === true) {
    return false
  }
  if (Boolean(current.originalMissing) !== Boolean(baseline.expectedOriginalMissing)) {
    return false
  }
  if (baseline.mode === 'unstaged') {
    if (baseline.requireRevertable && current.originalConversionFailed === true) {
      return false
    }
    return current.originalContent === baseline.expectedIndexContent
  }
  if (
    baseline.expectedHeadContent !== undefined &&
    current.originalContent !== baseline.expectedHeadContent
  ) {
    return false
  }
  return current.modifiedContent === baseline.expectedIndexContent
}

/**
 * Rereads the current index side before mutating the index or reverting from it. On mismatch,
 * refuses the action, notifies open diff / quick-diff views to reload, and refreshes SCM status.
 */
export async function verifyGitIndexBaseline(args: {
  git: RuntimeGitContext
  statusTarget: ScmStatusReadTarget | null
  relativePath: string
  baseline: GitIndexBaselineExpectation
  operation: 'stage' | 'unstage' | 'revert'
}): Promise<boolean> {
  const { git, statusTarget, relativePath, baseline, operation } = args
  let current: GitDiffResult
  try {
    current = await getRuntimeGitDiff(git, {
      filePath: relativePath,
      staged: baseline.mode === 'staged',
      ...(baseline.mode === 'staged' && baseline.oldPath ? { oldPath: baseline.oldPath } : {})
    })
  } catch (error) {
    console.error(`[HunkStaging] baseline verification before ${operation} failed`, error)
    showSourceControlEntryFailureToast({
      operation: operation === 'revert' ? 'discard' : operation,
      filePath: relativePath,
      error,
      worktreeId: git.worktreeId ?? null,
      worktreeName: basename(git.worktreePath)
    })
    return false
  }
  if (doesGitDiffMatchIndexBaseline(current, baseline)) {
    return true
  }
  toast.info(translate('editor.hunkStaging.indexChangedRefreshed', 'Index has changed, refreshed.'))
  notifyEditorGitIndexChange(gitIndexEntry(git, relativePath))
  if (statusTarget) {
    void readScmRepoStatus(statusTarget, { admissionTier: 'interactive' }).catch((error: unknown) =>
      console.warn('[HunkStaging] stale-baseline git status refresh failed', error)
    )
  }
  return false
}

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
  /** When supplied, verifies the index still matches this baseline before writing. */
  baseline?: GitIndexBaselineExpectation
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
  const { git, statusTarget, relativePath, content, operation, unstagePath, baseline } = args
  if (
    baseline &&
    !(await verifyGitIndexBaseline({
      git,
      statusTarget,
      relativePath,
      baseline,
      operation
    }))
  ) {
    return false
  }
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
