import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import {
  selectSshConnectionSnapshot,
  type RuntimeAwareSshStatusState
} from '@/store/slices/ssh/runtime-environment-ssh-selectors'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { SshConnectionStatus } from '../../../../../../../shared/remote-runtime/ssh/ssh-types'
import type { ScmRepo } from './scm-repo-types'

/** SSH states where the host cannot answer repository actions. */
const UNREACHABLE_SSH_STATUSES: ReadonlySet<SshConnectionStatus> = new Set([
  'disconnected',
  'auth-failed',
  'error',
  'reconnecting',
  'reconnection-failed'
])

type ScmHostState = Pick<AppState, 'runtimeStatusByEnvironmentId'> & RuntimeAwareSshStatusState

/** True after loss of contact or refusal; a first handshake is not a disconnect. */
export function isScmHostUnreachable(
  state: ScmHostState,
  target: RuntimeClientTarget | null,
  connectionId: string | null
): boolean {
  const environmentId = target?.kind === 'environment' ? target.environmentId : null
  if (environmentId !== null) {
    const snapshot = state.runtimeStatusByEnvironmentId.get(environmentId)?.snapshot
    if (
      snapshot?.transport === 'disconnected' ||
      (snapshot?.transport === 'connecting' && snapshot.hasBeenReady === true) ||
      snapshot?.verification === 'blocked' ||
      snapshot?.retired === true
    ) {
      return true
    }
  }
  const ssh = connectionId
    ? selectSshConnectionSnapshot(state, environmentId, connectionId)
    : undefined
  return (
    ssh !== undefined &&
    (UNREACHABLE_SSH_STATUSES.has(ssh.status) ||
      (ssh.status === 'connecting' && ssh.backgroundReconnect === true))
  )
}

/** Transport answered again, not merely connecting; reads issued earlier would fail. */
export function isScmHostReady(
  state: ScmHostState,
  target: RuntimeClientTarget | null,
  connectionId: string | null
): boolean {
  const environmentId = target?.kind === 'environment' ? target.environmentId : null
  if (environmentId !== null) {
    const snapshot = state.runtimeStatusByEnvironmentId.get(environmentId)?.snapshot
    if (
      snapshot?.transport !== 'ready' ||
      snapshot.verification === 'blocked' ||
      snapshot.retired === true
    ) {
      return false
    }
  }
  return (
    !connectionId ||
    selectSshConnectionSnapshot(state, environmentId, connectionId)?.status === 'connected'
  )
}

export function useScmHostReachable(
  target: RuntimeClientTarget | null,
  connectionId: string | null
): boolean {
  return useAppStore((state) => !isScmHostUnreachable(state, target, connectionId))
}

/** Each repo answers for its own host: a project-group member may live on another host. */
export function useScmRepoReachable(repo: ScmRepo | null): boolean {
  return useScmHostReachable(repo?.target ?? null, repo?.connectionId ?? null)
}
