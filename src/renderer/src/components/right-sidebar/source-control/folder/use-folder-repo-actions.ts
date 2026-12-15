import { useAppStore } from '@/store/index'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { isScmHostReady, useScmHostReachable } from '../scm/repos/use-scm-repo-reachable'

/** True while the folder's host lost contact or refused this client. */
export function useFolderReposDisconnected(
  target: RuntimeClientTarget | null,
  connectionId: string | null
): boolean {
  return !useScmHostReachable(target, connectionId)
}

/** True once the folder's own transport is ready again, not merely connecting. */
export function useFolderReposTransportReady(
  target: RuntimeClientTarget | null,
  connectionId: string | null
): boolean {
  return useAppStore((state) => isScmHostReady(state, target, connectionId))
}
