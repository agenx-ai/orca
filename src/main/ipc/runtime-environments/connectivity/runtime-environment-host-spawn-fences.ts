import type { RuntimeRpcFailure } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import {
  managedUpdateSpawnFencedResponse,
  waitForManagedUpdateSpawnFence
} from '../../../managed-server/lifecycle/orcad-managed-update-spawn-fence'
import {
  isHostSpawnFencedForWslMoveUndo,
  wslMoveUndoSpawnFencedResponse
} from '../../../persistence/moving-wsl-projects/cutover-recovery/wsl-move-undo-spawn-fence'

/** The refusal for a host spawn a WSL move undo or a managed server update holds back; null admits it. */
export async function hostSpawnFencedResponse(
  environment: { id: string; runtimeId?: string | null },
  method: string,
  timeoutMs: number | undefined
): Promise<RuntimeRpcFailure | null> {
  if (isHostSpawnFencedForWslMoveUndo(environment.id, method)) {
    return wslMoveUndoSpawnFencedResponse(environment, method)
  }
  if (!(await waitForManagedUpdateSpawnFence(environment.id, method, timeoutMs))) {
    return managedUpdateSpawnFencedResponse(environment, method)
  }
  return null
}
