import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { WorktreeOperationRouteState } from '@/lib/workspace/ownership/worktree-operation-route'
import '@/lib/editor/file-operations/editor-file-operation-owner'
import { resolveEditorOwnerRoute } from '@/lib/editor/file-operations/editor-file-operation-provenance'
import { editorSshBufferGeneration } from '@/lib/editor/file-operations/editor-file-child-owner'
import {
  isDetachedEditorBufferId,
  type EditorBufferViewIndex
} from '@/store/slices/editor/buffers/editor-buffer-views'
import {
  toRuntimeExecutionHostId,
  toSshExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'

export type EditorModelOwner = { environmentId: string | null; hostId: string | null }

export function resolveEditorModelOwner(
  file: Pick<
    OpenFile,
    'worktreeId' | 'runtimeEnvironmentId' | 'externalSshTargetId' | 'operationProvenance'
  >,
  state: WorktreeOperationRouteState
): EditorModelOwner {
  const captured = file.operationProvenance?.generation.route
  const owner = captured ? null : resolveEditorOwnerRoute(state, file.worktreeId)
  const route = captured ?? (owner?.kind === 'resolved' ? owner.route : null)
  const environmentId = captured
    ? captured.runtimeEnvironmentId
    : file.runtimeEnvironmentId !== undefined
      ? file.runtimeEnvironmentId?.trim() || null
      : (route?.runtimeEnvironmentId ?? null)
  const capturedAt = file.operationProvenance?.generation.authority?.at
  // An endpoint-local `at` would read as this client; only a nested SSH host refines the route.
  const hostId = captured
    ? capturedAt?.startsWith('ssh:')
      ? capturedAt
      : captured.executionHostId
    : file.externalSshTargetId
      ? toSshExecutionHostId(file.externalSshTargetId)
      : route &&
          (file.runtimeEnvironmentId === undefined ||
            (file.runtimeEnvironmentId || null) === route.runtimeEnvironmentId)
        ? route.executionHostId
        : environmentId
          ? toRuntimeExecutionHostId(environmentId)
          : null
  return { environmentId, hostId }
}

/** The owner key of a resolved owner; null while its host is unknown. */
export function resolvedEditorModelOwnerKey({
  environmentId,
  hostId
}: EditorModelOwner): string | null {
  if (!hostId) {
    return null
  }
  return hostId === 'local' && !environmentId ? '' : JSON.stringify([environmentId, hostId])
}

export function getEditorModelOwnerKey(
  file: OpenFile,
  state: WorktreeOperationRouteState & Partial<EditorBufferViewIndex>
): string {
  const owner = resolveEditorModelOwner(file, state)
  // Unresolved owners must not borrow another host's retained text.
  const ownerKey =
    resolvedEditorModelOwnerKey(owner) ??
    JSON.stringify([owner.environmentId, 'unresolved', file.worktreeId, file.id])
  if (file.gitRevision) {
    // A revision copy shares the working file's path but never its model.
    return JSON.stringify(['revision', file.gitRevision.oid, ownerKey])
  }
  const recordId = state.editorBufferIdOf?.[file.id]
  const sshGeneration = editorSshBufferGeneration(file.operationProvenance)
  const bufferOwnerKey =
    sshGeneration === null ? ownerKey : JSON.stringify([ownerKey, sshGeneration])
  // Detached records need separate models from their file’s other record; retain host ownership to isolate identical record IDs across hosts.
  return recordId !== undefined && isDetachedEditorBufferId(recordId)
    ? JSON.stringify(['detached', recordId, bufferOwnerKey])
    : bufferOwnerKey
}
