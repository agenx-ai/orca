import { useState } from 'react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { selectSshConnectionSnapshot } from '@/store/slices/ssh/runtime-environment-ssh-selectors'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { SshConnectionStatus } from '../../../../../../shared/remote-runtime/ssh/ssh-types'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { sourceControlSshConnectionId } from './source-control-ssh-owner'

export type WorktreeGitSshStatus = {
  connectionId: string | null
  key: string | null
  status: SshConnectionStatus | undefined
  ready: boolean
  probe: boolean
}

/** Keep read eligibility through a mirror gap; unknown is not an SSH disconnect. */
export function useWorktreeGitSshStatus(
  worktree: Pick<Worktree, 'id' | 'hostId'> | null | undefined,
  repo: Pick<Repo, 'executionHostId' | 'connectionId'> | null | undefined,
  executionHostId: ExecutionHostId,
  target: RuntimeClientTarget | null
): WorktreeGitSshStatus {
  const connectionId = sourceControlSshConnectionId(worktree, repo, executionHostId)
  const environmentId = target?.kind === 'environment' ? target.environmentId : null
  const key = connectionId ? JSON.stringify([environmentId, connectionId, worktree?.id]) : null
  const status = useAppStore((state) =>
    connectionId
      ? selectSshConnectionSnapshot(state, environmentId, connectionId)?.status
      : undefined
  )
  const runtimeReady = useAppStoreKey(
    'runtimeStatusByEnvironmentId',
    (runtimeStatusByEnvironmentId) => {
      const snapshot =
        environmentId === null
          ? undefined
          : runtimeStatusByEnvironmentId.get(environmentId)?.snapshot
      return (
        snapshot?.transport === 'ready' && snapshot.verification !== 'blocked' && !snapshot.retired
      )
    }
  )
  const ready = status === undefined ? undefined : status === 'connected'
  const [last, setLast] = useState({ key, ready })
  const previousReady = key === last.key ? last.ready : undefined
  if (key !== last.key || (ready !== undefined && ready !== previousReady)) {
    setLast({ key, ready })
  }
  const lastReady = environmentId !== null && previousReady === true
  return {
    connectionId,
    key,
    status,
    ready: !key || (ready ?? lastReady),
    probe: key !== null && runtimeReady && ready === undefined && !lastReady
  }
}
