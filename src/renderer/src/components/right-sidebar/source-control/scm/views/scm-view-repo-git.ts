import { useEffect, useRef, useState } from 'react'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { subscribeRuntimeHostContactRegained } from '@/runtime/hosts/connections/runtime-host-contact-regained'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { isFolderNestedGitSelector } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import { isLinkedWorktreeGitSelector } from '../../../../../../../shared/git/worktrees/git-linked-worktree-selector'
import {
  folderRepoStatusSignature,
  useFolderRepoRefsRevision,
  useOwnerRepoRefsRevision
} from '../../folder/folder-repo-refs-invalidation'
import { requireGitOwnerTarget } from '../../sync/worktree-git-owner-target'
import type { ScmRepo } from '../repos/scm-repo-types'

/** Where a repo's Git reads go; repo objects are rebuilt with every list change, this is not. */
export function scmRepoRouteKey(repo: ScmRepo): string {
  const target = repo.target
  const host = target ? (target.kind === 'environment' ? target.environmentId : 'local') : ''
  return `${repo.key}\0${repo.worktreePath}\0${host}\0${repo.connectionId ?? ''}`
}

export function scmRepoGitContext(repo: ScmRepo): RuntimeGitContext {
  return {
    target: requireGitOwnerTarget(repo.target),
    worktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    connectionId: repo.connectionId ?? undefined
  }
}

/**
 * Moves when a view's Git reads should rerun. Nested folder repos publish a refs revision, which
 * already follows their status reads; catalog worktrees follow HEAD, branch and upstream counts
 * from status and their own refs revision (other remote branches and tags).
 * While `failed`, regaining contact with the repo's host retries too.
 */
export function useScmRepoRefsSignature(repo: ScmRepo, failed = false): string {
  const id = repo.worktreeId
  const synthetic = isFolderNestedGitSelector(id) || isLinkedWorktreeGitSelector(id)
  const status = useAppStoreFields(
    ['gitStatusHeadByWorktree', 'gitStatusBranchByWorktree', 'remoteStatusesByWorktree'],
    (state) =>
      synthetic
        ? ''
        : (folderRepoStatusSignature(
            state.gitStatusHeadByWorktree[id],
            state.gitStatusBranchByWorktree[id],
            state.remoteStatusesByWorktree[id]
          ) ?? '')
  )
  const revision = useFolderRepoRefsRevision(id)
  const ownerRevision = useOwnerRepoRefsRevision(repo.key)
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const [retry, setRetry] = useState(0)
  const failedRef = useRef(failed)
  useEffect(() => {
    failedRef.current = failed
  })
  useEffect(() => {
    if (!environmentId) {
      return
    }
    // A successful read is not redone: the status reread after reconnecting moves the signature.
    return subscribeRuntimeHostContactRegained(environmentId, () => {
      if (failedRef.current) {
        setRetry((value) => value + 1)
      }
    })
  }, [environmentId])
  return `${status}\0${revision}\0${ownerRevision}\0${retry}`
}
