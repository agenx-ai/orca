import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import type { GitStatusEntry } from '../../../../../../../shared/git/status/git-status-types'
import { shortBranchName } from './scm-repo-list'
import type { ScmRepo, ScmRepoSummary } from './scm-repo-types'

const NO_ENTRIES: GitStatusEntry[] = []

/** Live row state for one repository; reads the app store directly, never a section snapshot. */
export function useScmRepoSummary(
  repo: Pick<ScmRepo, 'worktreeId' | 'initialBranch'>
): ScmRepoSummary {
  const id = repo.worktreeId
  const entries = useAppStore((state) => state.gitStatusByWorktree[id] ?? NO_ENTRIES)
  const statusKnown = useAppStore((state) => Object.hasOwn(state.gitStatusByWorktree, id))
  // undefined = no status read yet; null = detached.
  const statusBranch = useAppStore((state) =>
    Object.hasOwn(state.gitStatusBranchByWorktree, id)
      ? state.gitStatusBranchByWorktree[id]
      : undefined
  )
  const head = useAppStore((state) => state.gitStatusHeadByWorktree[id] ?? null)
  const upstream = useAppStore((state) => state.remoteStatusesByWorktree[id])
  const operation = useAppStore((state) => state.gitConflictOperationByWorktree[id] ?? 'unknown')
  const readError = useAppStore((state) => state.gitStatusReadErrorByWorktree[id] ?? null)
  const huge = useAppStore((state) => state.gitStatusHugeByWorktree[id] !== undefined)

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
