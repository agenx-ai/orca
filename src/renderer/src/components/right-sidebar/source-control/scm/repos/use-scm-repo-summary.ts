import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { GitStatusEntry } from '../../../../../../../shared/git/status/git-status-types'
import { shortBranchName } from './scm-repo-list'
import type { ScmRepo, ScmRepoSummary } from './scm-repo-types'

const NO_ENTRIES: GitStatusEntry[] = []

/** Live row state for one repository; reads the app store directly, never a section snapshot. */
export function useScmRepoSummary(
  repo: Pick<ScmRepo, 'worktreeId' | 'initialBranch'>
): ScmRepoSummary {
  const id = repo.worktreeId
  const entries = useAppStoreKey(
    'gitStatusByWorktree',
    (gitStatusByWorktree) => gitStatusByWorktree[id] ?? NO_ENTRIES
  )
  const statusKnown = useAppStoreKey('gitStatusByWorktree', (gitStatusByWorktree) =>
    Object.hasOwn(gitStatusByWorktree, id)
  )
  // undefined = no status read yet; null = detached.
  const statusBranch = useAppStoreKey('gitStatusBranchByWorktree', (gitStatusBranchByWorktree) =>
    Object.hasOwn(gitStatusBranchByWorktree, id) ? gitStatusBranchByWorktree[id] : undefined
  )
  const head = useAppStoreKey(
    'gitStatusHeadByWorktree',
    (gitStatusHeadByWorktree) => gitStatusHeadByWorktree[id] ?? null
  )
  const upstream = useAppStoreKey(
    'remoteStatusesByWorktree',
    (remoteStatusesByWorktree) => remoteStatusesByWorktree[id]
  )
  const operation = useAppStoreKey(
    'gitConflictOperationByWorktree',
    (gitConflictOperationByWorktree) => gitConflictOperationByWorktree[id] ?? 'unknown'
  )
  const readError = useAppStoreKey(
    'gitStatusReadErrorByWorktree',
    (gitStatusReadErrorByWorktree) => gitStatusReadErrorByWorktree[id] ?? null
  )
  const huge = useAppStoreKey(
    'gitStatusHugeByWorktree',
    (gitStatusHugeByWorktree) => gitStatusHugeByWorktree[id] !== undefined
  )

  const counts = useMemo(() => {
    let stagedCount = 0
    let workingTreeCount = 0
    let conflictCount = 0
    for (const entry of entries) {
      if (entry.conflictStatus === 'unresolved') {
        conflictCount++
      } else if (entry.area === 'staged') {
        stagedCount++
      } else {
        workingTreeCount++
      }
    }
    return { changeCount: entries.length, stagedCount, workingTreeCount, conflictCount }
  }, [entries])

  return useMemo(() => {
    const branch = statusBranch === undefined ? repo.initialBranch : shortBranchName(statusBranch)
    return {
      branch,
      detached: statusBranch === undefined ? null : statusBranch === null,
      head,
      ahead: upstream?.ahead ?? 0,
      behind: upstream?.behind ?? 0,
      hasUpstream: upstream?.hasUpstream ?? false,
      ...counts,
      operation,
      readError,
      huge,
      statusKnown
    }
  }, [
    counts,
    head,
    huge,
    operation,
    readError,
    repo.initialBranch,
    statusBranch,
    statusKnown,
    upstream
  ])
}
