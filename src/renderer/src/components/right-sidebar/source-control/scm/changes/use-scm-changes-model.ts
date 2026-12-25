import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { handleSourceControlCommitShortcut } from '../../commit/commit-shortcut'
import type { SourceControlPanelModel } from '../../panel/use-panel-model'
import type { SourceControlOperationContinue } from '../../panel/panel-props'
import { useTaskFolderMemberReviewFor } from '../../panel/task-folder-member-review-context'
import type { SequencerRecovery } from '../../listing/use-sequencer-recovery'
import { useScmWriteGate } from '../repos/scm-write-gate'
import type { ScmRepo } from '../repos/scm-repo-types'
import { useScmRepoSummary } from '../repos/use-scm-repo-summary'
import type { ScmRepoStatusBarModel } from '../../../../status-bar/use-scm-repo-status-bar'
import {
  GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_TASK_FOLDER_COMMIT_AMEND_RUNTIME_CAPABILITY
} from '../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { DropdownActionKind } from '../../../../../../../shared/source-control/dropdown/source-control-dropdown-item-types'
import { resolveScmChangesPrimaryAction } from './scm-changes-primary-action'
import {
  readLastCommitMessage,
  SCM_COMMIT_KINDS,
  scmChangesDropdownItems,
  scmChangesOperationState,
  scmChangesPrimaryCopy
} from './scm-changes-model-parts'
import { useLatest } from './use-latest'
import { useRebaseContinue } from './use-rebase-continue'
import { useSequencerContinue } from './use-sequencer-continue'
import { runScmRepoOperation } from './scm-repo-operation-lock'

/** The commit amend replaces; amend ends when the branch or HEAD moves away from it. */
type AmendState = { branch: string | null; head: string | null }
type CommitKind = 'commit' | 'commit_push' | 'commit_sync'

export type ScmChangesModel = SourceControlPanelModel & {
  /** The paused operation's Continue, shared by the operation row, the repo row and Ctrl+Enter. */
  continueAction: SourceControlOperationContinue | null
  /** A paused cherry-pick's or revert's Continue and Abort, shared with the operation row. */
  sequencerRecovery: SequencerRecovery | null
}

/**
 * The panel model with VS Code's Changes behavior on top: the button ladder (Continue, smart
 * commit, Publish, Sync Changes), Amend bound to the HEAD it amends, and every write held while
 * the repo's host is away. Async flows re-read the gate after each await, before their RPC.
 */
export function useScmChangesModel(
  model: SourceControlPanelModel,
  repo: ScmRepo,
  statusBar: ScmRepoStatusBarModel
): ScmChangesModel {
  const t = useTranslate()
  const gate = useScmWriteGate()
  const gateRef = useLatest(gate)
  const canWrite = (): boolean => gateRef.current.writable
  const confirm = useConfirmationDialog()
  const summary = useScmRepoSummary(repo)
  const rebase = useRebaseContinue(model, repo.key)
  const sequencer = useSequencerContinue(model, repo.key)
  // A task folder member amends through its reviewed commit, which needs its own host support.
  const isTaskMember = useTaskFolderMemberReviewFor(repo.worktreePath) !== null
  const amendSupport = useStructuredAgentSessionHostCapabilityState(
    model.activeRepoTarget,
    isTaskMember
      ? GIT_TASK_FOLDER_COMMIT_AMEND_RUNTIME_CAPABILITY
      : GIT_COMMIT_AMEND_RUNTIME_CAPABILITY
  )
  const [amend, setAmend] = useState<AmendState | null>(null)
  const [amendDropped, setAmendDropped] = useState(0)
  const { hasCommitMessage, operationStore } = model
  const headMoved =
    amend !== null && (amend.head !== summary.head || amend.branch !== summary.branch)
  // Clearing the message (a landed commit too) ends amend quietly; a moved HEAD ends it with a
  // notice and keeps the draft.
  if (amend !== null && (headMoved || !hasCommitMessage)) {
    setAmend(null)
    if (headMoved && hasCommitMessage) {
      setAmendDropped((count) => count + 1)
    }
  }
  useEffect(() => {
    if (amendDropped > 0) {
      toast.warning(
        translate(
          'sourceControl.changes.amendHeadMoved',
          'The last commit changed, so Amend was cancelled. Your message is kept.'
        )
      )
    }
  }, [amendDropped])
  const amendPending = amend !== null && !headMoved && hasCommitMessage
  const continuing = rebase?.busy === true || sequencer?.busy === true
  const busy = model.isCommitting || model.isExecutingBulk || continuing
  const amendBlocked =
    busy ||
    model.unresolvedConflicts.length > 0 ||
    model.isRemoteOperationActive ||
    model.conflictOperation !== 'unknown'
  const writeBlockedReason = gate.writable ? null : gate.reason
  const operation = model.conflictOperation
  const operationState = scmChangesOperationState(
    operation,
    {
      rebaseReady: rebase?.ready === true,
      busy: busy || model.isAbortingOperation,
      unresolvedConflicts: model.unresolvedConflicts.length,
      sequencerBlockedReason: sequencer?.blockedReason ?? null
    },
    t
  )
  const primaryAction = resolveScmChangesPrimaryAction(
    model.primaryAction,
    {
      hasMessage: hasCommitMessage,
      amendPending,
      amendBlocked,
      upstream: model.remoteStatusForActions ?? model.remoteStatus,
      syncAction: statusBar.view?.sync?.action ?? null,
      publishBlocked: statusBar.view?.sync?.blockedReason === 'no-remote',
      operation: operationState,
      writeBlockedReason
    },
    scmChangesPrimaryCopy(t)
  )

  const commitAmend = (): void => {
    const head = useAppStore.getState().gitStatusHeadByWorktree[repo.worktreeId] ?? null
    if (!amend || head !== amend.head) {
      setAmend(null)
      setAmendDropped((count) => count + 1)
      return
    }
    if (canWrite()) {
      const message = operationStore.getState().draft.trim()
      void runScmRepoOperation(repo.key, () => model.handleCommit(message, { amend: true }))
    }
  }

  const enterAmend = async (): Promise<void> => {
    if (amendBlocked || !model.activeWorktreeId) {
      return
    }
    const state = { branch: summary.branch, head: summary.head }
    if (!operationStore.getState().draft.trim()) {
      let last: string | null = null
      try {
        last = await readLastCommitMessage(model)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error))
        return
      }
      if (last === null) {
        toast.error(t('sourceControl.changes.noCommitToAmend', 'There is no commit to amend.'))
        return
      }
      if (!canWrite()) {
        return
      }
      const prefill = last
      model.updateCommitDraft((current) => (current.trim() ? current : prefill))
    }
    setAmend(state)
  }

  // VS Code's smart commit: with nothing staged, confirm, stage everything, then commit (and push).
  const stageAllThenCommit = (kind: CommitKind): void => {
    const message = operationStore.getState().draft.trim()
    if (busy || !message) {
      return
    }
    void (async () => {
      const confirmed = await confirm({
        title: t(
          'sourceControl.changes.smartCommitTitle',
          'There are no staged changes to commit.'
        ),
        description: t(
          'sourceControl.changes.smartCommitDescription',
          'Would you like to stage all your changes and commit them directly?'
        ),
        confirmLabel: t('sourceControl.changes.smartCommitConfirm', 'Stage All and Commit'),
        initialFocus: 'confirm'
      })
      if (!confirmed || !canWrite()) {
        return
      }
      await runScmRepoOperation(repo.key, async () => {
        if (!(await model.handleStageAllPrimary()) || !canWrite()) {
          return
        }
        const options = { skipStagedSnapshotCheck: true }
        await (kind === 'commit'
          ? model.handleCommit(message, options)
          : model.runCompoundCommitAction(kind === 'commit_push' ? 'push' : 'sync', options))
      })
    })()
  }

  const handlePrimaryClick = (): void => {
    if (primaryAction.disabled || !canWrite()) {
      return
    }
    if (primaryAction.continueOperation) {
      if (operation === 'rebase') {
        rebase?.run(canWrite)
      } else if (operation === 'merge') {
        void runScmRepoOperation(repo.key, () => model.handleCompleteMerge())
      } else {
        sequencer?.run(canWrite)
      }
      return
    }
    if (primaryAction.amend) {
      commitAmend()
      return
    }
    if (primaryAction.stageAll) {
      stageAllThenCommit('commit')
      return
    }
    if (primaryAction.kind === 'sync' && model.primaryAction.kind !== 'sync') {
      model.handleActionInvoke('sync')
      return
    }
    model.handlePrimaryClick()
  }

  const smartCommit = model.primaryAction.kind === 'stage'
  const handleActionInvoke = (kind: DropdownActionKind): void => {
    if (!canWrite()) {
      return
    }
    if (kind === 'commit_amend') {
      void enterAmend()
      return
    }
    if (SCM_COMMIT_KINDS.has(kind) && (amendPending || operationState)) {
      return
    }
    if (smartCommit && SCM_COMMIT_KINDS.has(kind)) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: SCM_COMMIT_KINDS holds only CommitKind values.
      stageAllThenCommit(kind as CommitKind)
      return
    }
    model.handleActionInvoke(kind)
  }

  const dropdownItems = scmChangesDropdownItems(
    model.dropdownItems,
    {
      smartCommit,
      smartCommitTitle: primaryAction.title,
      hasMessage: hasCommitMessage,
      busy,
      amendPending,
      amendSupported: amendSupport === 'supported',
      amendUpgradeReason:
        isTaskMember && amendSupport === 'unsupported'
          ? t(
              'sourceControl.repositories.hostUpgrade',
              'Update Orca on the host to use this action.'
            )
          : null,
      amendBlocked,
      writeBlockedReason
    },
    t
  )
  const continueAction: SourceControlOperationContinue | null = primaryAction.continueOperation
    ? {
        run: handlePrimaryClick,
        label: primaryAction.label,
        disabled: primaryAction.disabled,
        busy: model.isCommitting || continuing,
        title: primaryAction.title
      }
    : null
  const whenWritable =
    (action: () => void): (() => void) =>
    () => {
      if (canWrite()) {
        action()
      }
    }

  return {
    ...model,
    primaryAction,
    dropdownItems,
    continueAction,
    sequencerRecovery: sequencer?.recovery ?? null,
    handlePrimaryClick,
    handleActionInvoke,
    handleSourceControlKeyDown: (event) =>
      handleSourceControlCommitShortcut(event, primaryAction, handlePrimaryClick),
    handleCreatePrHeaderClick: whenWritable(model.handleCreatePrHeaderClick),
    handleRelinkSuppressedGitHubPR: whenWritable(model.handleRelinkSuppressedGitHubPR),
    confirmPendingDiscard: () => {
      if (canWrite()) {
        model.confirmPendingDiscard()
      } else {
        model.cancelPendingDiscard()
      }
    }
  }
}
