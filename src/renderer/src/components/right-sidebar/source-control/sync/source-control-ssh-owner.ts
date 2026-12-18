import {
  getRepoSshConnectionId,
  getSshTargetIdForExecutionHost,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'

export function sourceControlSshConnectionId(
  worktree: Pick<Worktree, 'hostId'> | null | undefined,
  repo: Pick<Repo, 'connectionId' | 'executionHostId'> | null | undefined,
  executionHostId: ExecutionHostId
): string | null {
  if (worktree?.hostId === 'local') {
    return null
  }
  return (
    getSshTargetIdForExecutionHost(worktree?.hostId ?? executionHostId) ??
    (repo ? getRepoSshConnectionId(repo) : null)
  )
}
