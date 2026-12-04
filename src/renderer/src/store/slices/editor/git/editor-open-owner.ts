import type { AppState } from '../../../types'
import type { EditorOpenTargetOptions } from '../types/open-file'
import '@/lib/editor/file-operations/editor-file-operation-owner'
import { captureEditorFileOperationProvenance } from '@/lib/editor/file-operations/editor-file-operation-provenance'
import { resolveDiffRuntimeEnvironmentId } from './diff-runtime-owner'

export function editorOpenOwner(
  state: AppState,
  worktreeId: string,
  options?: EditorOpenTargetOptions
) {
  const capture = () =>
    captureEditorFileOperationProvenance(
      state,
      worktreeId,
      options?.runtimeEnvironmentId,
      options?.runtimeEnvironmentId !== undefined,
      options?.executionHostId
    )
  let operationProvenance
  if (options?.executionHostId) {
    operationProvenance = capture()
  } else {
    try {
      operationProvenance = capture()
    } catch {
      /* Legacy records can precede their catalog. */
    }
  }
  const route = operationProvenance?.generation.route
  const hostId = route?.executionHostId

  return {
    runtimeEnvironmentId:
      route?.runtimeEnvironmentId ??
      resolveDiffRuntimeEnvironmentId(state, worktreeId, options?.runtimeEnvironmentId),
    ...(operationProvenance
      ? {
          operationProvenance,
          // Only direct SSH names the target; an explicit undefined clears a reused tab's stale marker.
          externalSshTargetId:
            hostId?.startsWith('ssh:') && route?.runtimeEnvironmentId === null
              ? decodeURIComponent(hostId.slice(4))
              : undefined
        }
      : {})
  }
}

/** Host is content identity; placement never changes an editor's id. */
export function qualifyEditorContentId(
  id: string,
  runtimeEnvironmentId?: string | null,
  executionHostId?: string
): string {
  const owner = executionHostId?.startsWith('ssh:') ? executionHostId : runtimeEnvironmentId
  return owner ? `${id}::owner::${encodeURIComponent(owner)}` : id
}
