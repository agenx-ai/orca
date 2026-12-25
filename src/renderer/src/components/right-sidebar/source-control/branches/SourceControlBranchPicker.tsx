import { useCallback, type ReactNode } from 'react'
import { useScmWriteGate } from '../scm/repos/scm-write-gate'
import type { SourceControlPanelModel } from '../panel/use-panel-model'
import { requireGitOwnerTarget } from '../sync/worktree-git-owner-target'
import { WorkspaceBranchPicker } from './WorkspaceBranchPicker'
import type { WorkspaceCopyStatus } from './use-workspace-copy-status'

export function SourceControlBranchPicker({
  model,
  status,
  trigger
}: {
  model: SourceControlPanelModel
  status?: WorkspaceCopyStatus
  trigger: ReactNode
}) {
  const {
    activeWorktree,
    activeWorktreeId,
    activeRepoTarget,
    activeRepo,
    branchName,
    recordBranchSwitchOutcome,
    refreshActiveGitStatusAfterMutation
  } = model
  const gate = useScmWriteGate()
  const onLanded = useCallback(
    () => recordBranchSwitchOutcome(refreshActiveGitStatusAfterMutation),
    [recordBranchSwitchOutcome, refreshActiveGitStatusAfterMutation]
  )
  if (!activeWorktree || !activeWorktreeId || !activeRepo || !activeRepoTarget) {
    return null
  }
  if (!gate.writable) {
    // Unmounting the picker closes an open popover, so a disconnect stops its writes too.
    return trigger
  }
  return (
    <WorkspaceBranchPicker
      worktreeId={activeWorktreeId}
      worktreePath={activeWorktree.path}
      hostId={model.scope?.executionHostId ?? activeWorktree.hostId ?? 'local'}
      repoId={activeRepo.id}
      target={requireGitOwnerTarget(activeRepoTarget)}
      branch={branchName}
      onLanded={onLanded}
      status={status}
      trigger={trigger}
    />
  )
}
