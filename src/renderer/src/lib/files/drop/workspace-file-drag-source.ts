import { useAppStore } from '@/store/index'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { getKnownExecutionHostIdForWorktree } from '../../workspace/ownership/worktree-runtime-owner'
import { runtimeEnvironmentIdForWorkspaceOwner } from '../../workspace/ownership/resolve-owner'
import type { WorktreeGitCopy } from '../../workspace/ownership/worktree-git-copy'
import {
  parseExecutionHostId,
  parseRoutableExecutionHostId,
  toRuntimeExecutionHostId,
  toSshExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { writeWorkspaceFileDragSourceIfResolved } from './workspace-file-drag'

/** Synthetic Git selectors have no catalog row; use the folder scope's fixed owner. */
export function writeWorkspaceFileDragSourceForGitWorktree(
  dataTransfer: Pick<DataTransfer, 'setData'>,
  worktreeId: string,
  scope: { placementWorkspaceId: string; gitCopy?: WorktreeGitCopy } | null
): void {
  if (!scope?.gitCopy) {
    writeWorkspaceFileDragSourceForWorkspace(dataTransfer, worktreeId)
    return
  }
  const { gitCopy } = scope
  const host = parseRoutableExecutionHostId(gitCopy.hostId)
  if (!host) {
    return
  }
  const runtimeEnvironmentId = runtimeTargetEnvironmentId(gitCopy.transport)
  // A runtime-hosted repo can live on a downstream SSH target of that runtime.
  let executionHostId = host.id
  if (host.kind !== 'ssh' && runtimeEnvironmentId) {
    executionHostId = gitCopy.connectionId
      ? toSshExecutionHostId(gitCopy.connectionId)
      : host.kind === 'local'
        ? toRuntimeExecutionHostId(runtimeEnvironmentId)
        : host.id
  }
  writeWorkspaceFileDragSourceIfResolved(
    dataTransfer,
    scope.placementWorkspaceId,
    executionHostId,
    runtimeEnvironmentId
  )
}

/** Resolve the live workspace owner rather than capturing it with the listing. */
export function writeWorkspaceFileDragSourceForWorkspace(
  dataTransfer: Pick<DataTransfer, 'setData'>,
  workspaceId: string
): void {
  const state = useAppStore.getState()
  const owner = runtimeEnvironmentIdForWorkspaceOwner(state, { workspaceId })
  // Why: a drop reads or uploads the files from the source host, so a twin names none.
  if (owner.kind === 'ambiguous') {
    return
  }
  const executionHostId = getKnownExecutionHostIdForWorktree(state, workspaceId)
  const runtimeEnvironmentId = owner.environmentId
  const sourceExecutionHostId =
    executionHostId === 'local' && runtimeEnvironmentId
      ? toRuntimeExecutionHostId(runtimeEnvironmentId)
      : executionHostId
  writeWorkspaceFileDragSourceIfResolved(
    dataTransfer,
    workspaceId,
    sourceExecutionHostId,
    parseExecutionHostId(executionHostId)?.kind === 'ssh' ? runtimeEnvironmentId : undefined
  )
}
