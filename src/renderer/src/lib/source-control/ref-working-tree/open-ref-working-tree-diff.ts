import { useAppStore } from '@/store'
import type { EditorOpenTargetOptions } from '@/store/slices/editor/types/open-file'
import { translate } from '@/i18n/i18n'
import { getRuntimeGitRefWorkingTreeChanges } from '@/runtime/source-control/git/runtime-git-diff-client'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { folderWorkspaceIdFromNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import {
  type ExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  toSshExecutionHostId
} from '../../../../../shared/execution-host/execution-host'

export type OpenRefWorkingTreeDiffArgs = {
  /** The repository's owner; `worktreeId` is also the editor tab's worktree. */
  context: RuntimeGitContext
  /** Any revision Git resolves to a commit, such as a branch name. */
  ref: string
  /** Shown as "<label> ↔ Working Tree". */
  label: string
  /** Where the tab shows; its content host is always the one that answered the list. */
  placement?: Pick<EditorOpenTargetOptions, 'placementWorkspaceId' | 'targetGroupId'>
}

/** The host that answered the list; the tab and its file reads stay on it. */
export function listingHost(context: RuntimeGitContext): {
  executionHostId: ExecutionHostId
  runtimeEnvironmentId: string | null
} {
  const { target } = context
  if (target.kind === 'environment') {
    return {
      executionHostId: toRuntimeExecutionHostId(target.environmentId),
      runtimeEnvironmentId: target.environmentId
    }
  }
  return {
    executionHostId: context.connectionId
      ? toSshExecutionHostId(context.connectionId)
      : LOCAL_EXECUTION_HOST_ID,
    runtimeEnvironmentId: null
  }
}

/**
 * Open every file that differs between `ref` and the working tree in one diff tab, placed in the
 * owning workspace (a nested folder repo's folder). Rejects with Git's message or a too-large notice.
 */
export async function openRefWorkingTreeDiff({
  context,
  ref,
  label,
  placement
}: OpenRefWorkingTreeDiffArgs): Promise<void> {
  const worktreeId = context.worktreeId
  if (!worktreeId) {
    throw new Error('Missing worktree selector')
  }
  const changes = await getRuntimeGitRefWorkingTreeChanges(context, ref, { wakeWslDistro: true })
  if (changes.tooLarge) {
    throw new Error(
      translate(
        'sourceControl.refWorkingTree.tooLarge',
        'Too many changed files ({{count}}) to list over this connection.',
        { count: changes.tooLarge.entryCount }
      )
    )
  }
  const nestedFolderId = folderWorkspaceIdFromNestedGitSelector(worktreeId)
  useAppStore
    .getState()
    .openRefWorkingTreeAllDiffs(
      worktreeId,
      context.worktreePath,
      { ref, label, commitOid: changes.commitOid },
      changes.entries,
      {
        ...listingHost(context),
        targetGroupId: placement?.targetGroupId,
        placementWorkspaceId:
          placement?.placementWorkspaceId ??
          (nestedFolderId ? folderWorkspaceKey(nestedFolderId) : worktreeId)
      }
    )
}
