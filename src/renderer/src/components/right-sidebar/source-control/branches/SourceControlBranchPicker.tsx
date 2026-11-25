import { useCallback, type ReactNode } from 'react'
import { ChevronDown, GitBranch } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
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
  trigger?: ReactNode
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
  const t = useTranslate()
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
    return (
      trigger ?? (
        <button
          type="button"
          disabled
          title={gate.reason ?? undefined}
          aria-label={t('sourceControl.branchPicker.switch', 'Switch branch: {{branch}}', {
            branch: branchName
          })}
          className="flex min-w-0 items-center gap-1 rounded-sm font-mono text-[10.5px] font-medium text-foreground opacity-50"
        >
          <GitBranch className="size-3 shrink-0" />
          <span className="truncate">{branchName}</span>
          <ChevronDown className="size-3 shrink-0" />
        </button>
      )
    )
  }
  return (
    <WorkspaceBranchPicker
      worktreeId={activeWorktreeId}
      worktreePath={activeWorktree.path}
      hostId={activeWorktree.hostId ?? 'local'}
      repoId={activeRepo.id}
      target={requireGitOwnerTarget(activeRepoTarget)}
      branch={branchName}
      onLanded={onLanded}
      status={status}
      trigger={trigger}
    />
  )
}
