import { useAppStore } from '@/store/index'
import type { GitStatusEntry } from '../../../../../../../shared/git/status/git-status-types'
import type { WorkspaceCopyStatus } from '../../branches/use-workspace-copy-status'
import type { ScmRepo } from '../repos/scm-repo-types'

const NO_ENTRIES: GitStatusEntry[] = []

/**
 * A scanned repo's status slots, which the SCM refresh keeps current; the branch picker uses them
 * instead of reading the repo again. Undefined for catalog worktrees, whose picker already reads
 * the shared slots when its copy owns them.
 */
export function useScmRepoCopyStatus(repo: ScmRepo): WorkspaceCopyStatus | undefined {
  const id = repo.origin === 'nested' ? repo.worktreeId : null
  const statusKnown = useAppStore((state) =>
    id ? Object.hasOwn(state.gitStatusByWorktree, id) : false
  )
  const entries = useAppStore((state) => (id ? state.gitStatusByWorktree[id] : undefined))
  const statusReadError = useAppStore((state) =>
    id ? state.gitStatusReadErrorByWorktree[id] : undefined
  )
  const conflictOperation = useAppStore((state) =>
    id ? state.gitConflictOperationByWorktree[id] : undefined
  )
  if (!id) {
    return undefined
  }
  return {
    statusKnown,
    statusReadError: statusReadError ?? undefined,
    conflictOperation: conflictOperation ?? 'unknown',
    entries: entries ?? NO_ENTRIES
  }
}
