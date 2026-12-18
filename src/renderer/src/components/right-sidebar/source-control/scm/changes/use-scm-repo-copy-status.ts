import { useAppStoreKey } from '@/store/use-app-store-keys'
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
  const statusKnown = useAppStoreKey('gitStatusByWorktree', (gitStatusByWorktree) =>
    id ? Object.hasOwn(gitStatusByWorktree, id) : false
  )
  const entries = useAppStoreKey('gitStatusByWorktree', (gitStatusByWorktree) =>
    id ? gitStatusByWorktree[id] : undefined
  )
  const statusReadError = useAppStoreKey(
    'gitStatusReadErrorByWorktree',
    (gitStatusReadErrorByWorktree) => (id ? gitStatusReadErrorByWorktree[id] : undefined)
  )
  const conflictOperation = useAppStoreKey(
    'gitConflictOperationByWorktree',
    (gitConflictOperationByWorktree) => (id ? gitConflictOperationByWorktree[id] : undefined)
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
