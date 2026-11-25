import { useEffect, useState } from 'react'
import { useSourceControlState } from '../panel/worktree-scope'
import { useAppStateValueWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import {
  gitGraphScope,
  gitGraphSupport,
  probeGitGraphSupport
} from '@/lib/source-control/graph/git-graph-tab'

/**
 * Whether the repo's host can open the Git Graph tab; null while unknown or unresolvable.
 * `executionHostId` pins the host where one worktree id is listed on several hosts.
 */
export function useGitGraphSupport(
  worktreeId: string,
  executionHostId?: ExecutionHostId
): boolean | null {
  // Hidden section bodies stop these subscriptions; a primitive key keeps unrelated writes from rendering.
  const owner = useSourceControlState((state) =>
    JSON.stringify([worktreeId, gitGraphScope(worktreeId, state, executionHostId)?.route])
  )
  const status = useAppStateValueWithHostStatuses((state, statuses) => {
    const environmentId = gitGraphScope(worktreeId, state, executionHostId)?.route
      .runtimeEnvironmentId
    return environmentId ? statuses.get(environmentId) : undefined
  })
  const [probe, setProbe] = useState<{ owner: string; support: boolean | null }>()
  useEffect(() => {
    let current = true
    setProbe({ owner, support: gitGraphSupport(worktreeId, executionHostId) })
    void probeGitGraphSupport(worktreeId, executionHostId)
      .then((value) => {
        if (current) {
          setProbe({ owner, support: value })
        }
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [worktreeId, executionHostId, owner, status])
  return probe?.owner === owner ? probe.support : null
}
