import type { useAppStore } from '@/store/index'
import { findIndexedWorktreeOwnerForHost } from '../../workspace/ownership/worktree-runtime-owner-index'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type {
  resolveWorktreeOperationRoute,
  WorktreeOperationRouteState
} from '../../workspace/ownership/worktree-operation-route'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { getRuntimePathBasename } from '../../../../../shared/file-access/cross-platform-path'
import { getSshTargetIdForExecutionHost } from '../../../../../shared/execution-host/execution-host'
import {
  FOLDER_ROOT_REPO_PATH,
  folderNestedRepoId,
  folderNestedRepoPath,
  parseFolderNestedGitSelector
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import { folderIdOfSelector } from '../../../../../shared/workspace/identity/workspace-scope'
import type { Worktree } from '../../../../../shared/worktree/types'

type NestedFolderScopeState = WorktreeOperationRouteState &
  Pick<ReturnType<typeof useAppStore.getState>, 'repos' | 'worktreesByRepo'>

/** Nested folder repos have no catalog rows; build the same scope from the owning folder workspace. */
export function nestedFolderGraphScope(
  worktreeId: string,
  state: NestedFolderScopeState,
  route: ReturnType<typeof resolveWorktreeOperationRoute>
) {
  const parsed = parseFolderNestedGitSelector(worktreeId)
  if (!parsed || !route?.executionHostId) {
    return null
  }
  const folderId = folderIdOfSelector(parsed.folderSelector)
  // An "Open as Folder" project roots its nested repos at its own catalog worktree.
  const folderPath = folderId
    ? selectFolderWorkspaces(state)?.find((row) => row.id === folderId)?.folderPath
    : findIndexedWorktreeOwnerForHost(
        selectWorktreesByRepo(state),
        parsed.folderSelector,
        route.executionHostId
      )?.path
  if (!folderPath) {
    return null
  }
  const path = folderNestedRepoPath(folderPath, parsed.relativePath)
  const worktree: Worktree = {
    id: worktreeId,
    repoId: folderNestedRepoId(parsed.folderSelector, parsed.relativePath),
    displayName:
      parsed.relativePath === FOLDER_ROOT_REPO_PATH
        ? getRuntimePathBasename(folderPath)
        : parsed.relativePath,
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0,
    path,
    head: '',
    branch: '',
    isBare: false,
    isMainWorktree: false,
    hostId: route.executionHostId
  }
  return {
    worktree,
    route,
    connectionId: getSshTargetIdForExecutionHost(route.executionHostId),
    target: runtimeTargetForOwnerEnvironment(route.runtimeEnvironmentId)
  }
}
