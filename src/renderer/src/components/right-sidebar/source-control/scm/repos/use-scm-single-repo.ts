import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useRepoById } from '@/store/repos/use-repository-catalog'
import { runtimeTargetForWorkspaceOwner } from '@/lib/workspace/ownership/resolve-owner'
import { worktreeGitCopyHostId } from '@/lib/workspace/ownership/worktree-git-copy'
import { getExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import type { AppState } from '@/store/types'
import type { ExecutionHostId } from '../../../../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { isGitRepoKind } from '../../../../../../../shared/repository/repo-kind'
import type { ScmRepoListInput } from './scm-repo-list'

/** Primitive key for a transport, so store selectors compare by value. */
export function targetKey(target: RuntimeClientTarget | null): string {
  return target ? (target.kind === 'environment' ? `env:${target.environmentId}` : 'local') : ''
}

export function targetFromKey(key: string): RuntimeClientTarget | null {
  return key === '' ? null : runtimeTargetForOwnerEnvironment(key === 'local' ? null : key.slice(4))
}

/** The selected copy's host; ids repeat across hosts, so row, connection and target follow it. */
function singleRepoHostId(state: AppState, worktreeId: string | null): ExecutionHostId {
  return (
    (worktreeId ? worktreeGitCopyHostId(state, worktreeId) : null) ??
    getExecutionHostIdForWorktree(state, worktreeId)
  )
}

/**
 * The ordinary single-repo workspace's source for buildScmRepoList: the catalog row of the selected
 * copy and its owner transport. Null unless `worktreeId` names a git repository's worktree.
 */
export function useScmSingleRepoSource(worktreeId: string | null): {
  single: ScmRepoListInput['single']
  /** Where the workspace's own repo runs, even before its row is known. */
  hostId: ExecutionHostId
} {
  const hostId = useAppStore((state) => singleRepoHostId(state, worktreeId))
  const worktree = useAppStore((state) => {
    if (!worktreeId) {
      return null
    }
    const copyHostId = worktreeGitCopyHostId(state, worktreeId)
    // An unplaced twin keeps the unqualified lookup the panel always used.
    return (
      (copyHostId
        ? state.getKnownWorktreeById(worktreeId, copyHostId)
        : state.getKnownWorktreeById(worktreeId)) ?? null
    )
  })
  const repo = useRepoById(worktree?.repoId ?? null)
  const ownerTargetKey = useAppStore((state) =>
    worktree
      ? targetKey(
          runtimeTargetForWorkspaceOwner(state, {
            workspaceId: worktree.id,
            ...(worktree.hostId ? { hostId } : {})
          })
        )
      : ''
  )
  const single = useMemo(
    () =>
      worktree && repo && isGitRepoKind(repo)
        ? {
            worktree,
            repo,
            executionHostId: hostId,
            target: targetFromKey(ownerTargetKey)
          }
        : null,
    [hostId, ownerTargetKey, repo, worktree]
  )
  return { single, hostId }
}
