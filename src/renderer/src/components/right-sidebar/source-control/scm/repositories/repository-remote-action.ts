import { useAppStore } from '@/store/index'
import { worktreeCopyPushTarget } from '@/lib/workspace/ownership/worktree-git-copy'
import type { TaskFolderMemberReviewValue } from '../../panel/task-folder-member-review-context'
import type { ScmRepo } from '../repos/scm-repo-types'
import type { RepositoryRemoteAction } from './repository-action-prompts'

/** Runs the existing fetch, pull or push for this checkout and its configured destination. */
export function runRepositoryRemoteAction(
  repo: ScmRepo,
  kind: RepositoryRemoteAction,
  memberReview: TaskFolderMemberReviewValue | null
): Promise<void> {
  const store = useAppStore.getState()
  const { worktreeId, worktreePath, executionHostId, connectionId, target } = repo
  const pushTarget = worktreeCopyPushTarget(store, worktreeId, executionHostId)
  const id = connectionId ?? undefined
  const options = { runtimeTarget: target }
  if (kind === 'fetch') {
    return store.fetchBranch(worktreeId, worktreePath, id, pushTarget, options)
  }
  if (kind === 'pull') {
    return store.pullBranch(worktreeId, worktreePath, id, pushTarget, options)
  }
  return store.pushBranch(worktreeId, worktreePath, false, id, pushTarget, {
    ...options,
    ...(memberReview ? { reviewedPush: () => memberReview.push({ pushTarget }) } : {})
  })
}
