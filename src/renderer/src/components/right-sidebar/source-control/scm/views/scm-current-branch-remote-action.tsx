import { ArrowDown, ArrowUp, Loader2 } from 'lucide-react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTaskFolderMemberReviewFor } from '../../panel/task-folder-member-review-context'
import { runRepositoryRemoteAction } from '../repositories/repository-remote-action'
import type { ScmRepo } from '../repos/scm-repo-types'
import { useScmWriteGate } from '../repos/scm-write-gate'
import { ScmViewRowAction } from './scm-view-row-action'
import { settleScmViewWrite } from './use-scm-view-write'

export function ScmCurrentBranchRemoteAction({
  repo,
  action,
  label,
  testId,
  branch,
  disabled
}: {
  repo: ScmRepo
  action: 'push' | 'pull'
  label: string
  testId: string
  branch?: string
  disabled: boolean
}): React.JSX.Element {
  const gate = useScmWriteGate()
  const memberReview = useTaskFolderMemberReviewFor(repo.worktreePath)
  const busy = useAppStoreKey(
    'remoteOperations',
    (remoteOperations) =>
      remoteOperations.find((operation) => operation.worktreeId === repo.worktreeId)?.kind
  )
  const Icon = busy === action ? Loader2 : action === 'push' ? ArrowUp : ArrowDown
  return (
    <ScmViewRowAction
      data-testid={testId}
      data-branch={branch}
      label={label}
      blockedReason={gate.reason}
      disabled={disabled || !repo.target || busy !== undefined}
      onClick={() => {
        // Store actions already report failures.
        const settle = () => {
          memberReview?.onPanelMutation?.()
          settleScmViewWrite(repo)
        }
        void runRepositoryRemoteAction(repo, action, memberReview).then(settle, settle)
      }}
    >
      <Icon className={busy === action ? 'size-3 animate-spin' : 'size-3'} />
    </ScmViewRowAction>
  )
}
