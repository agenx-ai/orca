import type { RuntimeRpcFailure } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import {
  managedUpdateSpawnFencedResponse,
  waitForManagedUpdateSpawnFence
} from '../../../managed-server/lifecycle/orcad-managed-update-spawn-fence'

/** The refusal for a host spawn a managed server update holds back; null admits it. */
export async function hostSpawnFencedResponse(
  environment: { id: string; runtimeId?: string | null },
  method: string,
  timeoutMs: number | undefined
): Promise<RuntimeRpcFailure | null> {
  if (!(await waitForManagedUpdateSpawnFence(environment.id, method, timeoutMs))) {
    return managedUpdateSpawnFencedResponse(environment, method)
  }
  return null
}
