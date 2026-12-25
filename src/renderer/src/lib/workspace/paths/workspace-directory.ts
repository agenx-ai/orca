import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { AppState } from '@/store/types'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type { WorkspaceRecordState } from '@/store/workspaces/selection/workspace-host-target'
import {
  folderNestedRepoPath,
  parseFolderNestedGitSelector
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import { parseLinkedWorktreeGitSelector } from '../../../../../shared/git/worktrees/git-linked-worktree-selector'

// Skill discovery omits detected rows, so detected-only workspaces have no directory there.
export type WorkspaceDirectoryState = WorkspaceRecordState &
  Pick<AppState, 'floatingWorkspacePath'> &
  Partial<Pick<AppState, 'detectedWorktreesByRepo'>>

const NO_DETECTED_WORKTREES: AppState['detectedWorktreesByRepo'] = {}

export type WorkspaceDirectories = {
  worktreePath: string
  taskFolderRoot: string | null
}

/**
 * Resolve a workspace or nested repository path, with the multi-repo Task Folder root when present.
 * `executionHostId` narrows the lookup to one host's row.
 */
export function resolveWorkspaceDirectories(
  state: WorkspaceDirectoryState,
  worktreeId: string,
  executionHostId?: ExecutionHostId | null
): WorkspaceDirectories | null {
  const linked = parseLinkedWorktreeGitSelector(worktreeId)
  if (linked) {
    return resolveWorkspaceDirectories(state, linked.parentSelector, executionHostId)
      ? { worktreePath: linked.worktreePath, taskFolderRoot: null }
      : null
  }
  const nested = parseFolderNestedGitSelector(worktreeId)
  if (nested) {
    const folder = resolveWorkspaceDirectories(state, nested.folderSelector, executionHostId)
    return folder
      ? {
          worktreePath: folderNestedRepoPath(folder.worktreePath, nested.relativePath),
          taskFolderRoot: null
        }
      : null
  }
  const catalog = {
    projectGroups: state.projectGroups,
    repos: state.repos,
    worktreesByRepo: selectWorktreesByRepo(state),
    detectedWorktreesByRepo: state.detectedWorktreesByRepo ?? NO_DETECTED_WORKTREES,
    folderWorkspaces: selectFolderWorkspaces(state),
    floatingWorkspacePath: state.floatingWorkspacePath
  }
  const worktree = findKnownWorktreeById(catalog, worktreeId, executionHostId ?? undefined)
  if (!worktree?.path) {
    return null
  }
  return {
    worktreePath: worktree.path,
    taskFolderRoot: worktree.taskFolderRoot?.trim() || null
  }
}

/**
 * Where a workspace lives on disk: a catalog worktree, a folder workspace, or the floating
 * workspace. `executionHostId` narrows the lookup to one host's row.
 */
export function resolveWorkspaceDirectory(
  state: WorkspaceDirectoryState,
  worktreeId: string,
  executionHostId?: ExecutionHostId | null
): string | null {
  return resolveWorkspaceDirectories(state, worktreeId, executionHostId)?.worktreePath ?? null
}
