import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useRepoById } from '@/store/repos/use-repository-catalog'
import { selectSidebarChildrenByParentIdentity } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  folderWorkspaceRepoId,
  getFolderWorkspaceWorktree
} from '../../../../../../../shared/folder-workspaces/folder-workspace-worktree'
import type { Repo } from '../../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../../shared/worktree/types'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { isFolderRepo } from '../../../../../../../shared/repository/repo-kind'
import {
  getRepoExecutionHostId,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../../../shared/execution-host/execution-host'
import {
  getAttachedWorktreesForFolderWorkspace,
  type AttachedWorktreeResolution
} from '../../../folder-workspaces/folder-workspace-attached-worktrees'

export type ScmFolderRoot = {
  folderRepo: Repo
  folderWorktree: Worktree
  folderPath: string
  executionHostId: ExecutionHostId
  /** Null for a direct-SSH folder: folder scans run on an Orca runtime, which that host lacks. */
  target: RuntimeClientTarget | null
  directSsh: boolean
}

/**
 * The active folder workspace (or folder project default workspace) as a nested-repo root, plus
 * the project group's attached owners. The folder root is synthetic, never a catalog row.
 */
export function useScmFolderRoot(): {
  root: ScmFolderRoot | null
  resolution: AttachedWorktreeResolution
} {
  const activeWorkspaceKey = useAppStore((state) => state.activeWorkspaceKey)
  const activeWorktreeId = useAppStore((state) => state.activeWorktreeId)
  const activeWorktree = useAppStore((state) =>
    state.activeWorktreeId ? (state.getKnownWorktreeById(state.activeWorktreeId) ?? null) : null
  )
  const activeRepo = useRepoById(activeWorktree?.repoId ?? null)
  const executionHostId = useAppStore((state) => state.activeWorkspaceExecutionHostId)
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)
  const childrenByParentIdentity = useAppStoreWithHostStatuses(
    selectSidebarChildrenByParentIdentity
  )
  const workspaceLineageByChildKey = useAppStore((state) => state.workspaceLineageByChildKey)
  const worktreeLineageById = useAppStore((state) => state.worktreeLineageById)
  const resolution = useMemo(
    () =>
      getAttachedWorktreesForFolderWorkspace({
        activeWorkspaceKey,
        activeWorktreeId,
        executionHostId,
        folderWorkspaces,
        childrenByParentIdentity,
        workspaceLineageByChildKey,
        worktreeLineageById
      }),
    [
      activeWorkspaceKey,
      activeWorktreeId,
      executionHostId,
      folderWorkspaces,
      childrenByParentIdentity,
      workspaceLineageByChildKey,
      worktreeLineageById
    ]
  )
  const folder = resolution.folderWorkspace
  // A folder project's default workspace is its own checkout; treat it as a nested-repo root too.
  const folderProjectWorktree =
    !folder && activeWorktree && activeRepo && isFolderRepo(activeRepo) ? activeWorktree : null
  const folderWorktree = useMemo(
    () =>
      folder
        ? getFolderWorkspaceWorktree(folder, {
            hostId: folder.executionHostId ?? executionHostId ?? 'local',
            connectionId: folder.connectionId ?? null
          })
        : folderProjectWorktree,
    [executionHostId, folder, folderProjectWorktree]
  )
  const folderRepo = useMemo<Repo | null>(
    () =>
      folder
        ? {
            id: folderWorkspaceRepoId(folder.projectGroupId),
            path: folder.folderPath,
            displayName: folder.name,
            badgeColor: 'gray',
            addedAt: folder.createdAt,
            kind: 'folder',
            connectionId: folder.connectionId ?? null,
            executionHostId: folder.executionHostId ?? executionHostId ?? null,
            projectGroupId: folder.projectGroupId
          }
        : folderProjectWorktree && activeRepo
          ? activeRepo
          : null,
    [activeRepo, executionHostId, folder, folderProjectWorktree]
  )
  const root = useMemo<ScmFolderRoot | null>(() => {
    if (!folderWorktree || !folderRepo) {
      return null
    }
    const rootHostId =
      folderWorktree.hostId ?? executionHostId ?? getRepoExecutionHostId(folderRepo)
    const directSsh = parseExecutionHostId(rootHostId)?.kind === 'ssh'
    return {
      folderRepo,
      folderWorktree,
      folderPath: folderRepo.path,
      executionHostId: rootHostId,
      target: directSsh ? null : ipcOrRuntimeTargetForHostId(rootHostId),
      directSsh
    }
  }, [executionHostId, folderRepo, folderWorktree])
  return { root, resolution }
}
