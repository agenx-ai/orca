import {
  allocateAddRepoEntryRequestId,
  type AddRepoDirectoryEntry
} from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { TreeNode } from '../tree/file-explorer-types'

function directoryProjectOwner(node: TreeNode, activeRepo: Repo | null) {
  const owner = node.operationOwner
  // Project admission is served on the app or paired server itself, not on an SSH target.
  return node.isDirectory &&
    activeRepo &&
    (owner?.kind === 'local' ||
      (owner?.kind === 'runtime' &&
        parseExecutionHostId(owner.executionHostId)?.kind === 'runtime'))
    ? owner
    : null
}

export function canShowAddAsProjectAction(node: TreeNode, activeRepo: Repo | null): boolean {
  return directoryProjectOwner(node, activeRepo) !== null
}

export function buildAddProjectFromFolderEntry(
  node: TreeNode,
  activeRepo: Repo | null
): AddRepoDirectoryEntry | null {
  const owner = directoryProjectOwner(node, activeRepo)
  if (!owner) {
    return null
  }
  return buildAddProjectDirectoryEntry(
    node.path,
    owner.kind === 'runtime' ? owner.executionHostId : 'local',
    owner.kind === 'runtime' ? owner.environmentId : null
  )
}

/** The Add Project request for a directory on this machine, or on a paired server. */
export function buildAddProjectDirectoryEntry(
  path: string,
  hostId: ExecutionHostId,
  runtimeEnvironmentId: string | null
): AddRepoDirectoryEntry {
  return {
    id: allocateAddRepoEntryRequestId(),
    kind: 'directory',
    path,
    hostId,
    runtimeEnvironmentId
  }
}
