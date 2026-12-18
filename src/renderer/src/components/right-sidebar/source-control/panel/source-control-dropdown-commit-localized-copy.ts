import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import {
  COMMIT_MESSAGE_REQUIRED_REASON,
  type CommitDisabledReason
} from '../../../../../../shared/source-control/decisions/source-control-commit-eligibility'
import type { CommitDropdownCopy } from '../../../../../../shared/source-control/dropdown/source-control-dropdown-commit-items'

function localizedCommitDisabledReason(reason: CommitDisabledReason): string {
  switch (reason) {
    case 'Resolve conflicts before committing':
      return translate(
        'auto.components.right.sidebar.source.control.primary.action.a6457b46a7',
        'Resolve conflicts before committing'
      )
    case 'Stage at least one file to commit':
      return translate(
        'auto.components.right.sidebar.source.control.primary.action.fa3bd4f40c',
        'Stage at least one file to commit'
      )
    case COMMIT_MESSAGE_REQUIRED_REASON:
      return translate(
        'auto.components.right.sidebar.source.control.primary.action.f01f16d77f',
        'Enter a commit message to commit'
      )
  }
}

function localizedCommitDisabledStatus(reason: CommitDisabledReason): string {
  switch (reason) {
    case 'Resolve conflicts before committing':
      return translate(
        'auto.components.right.sidebar.source.control.dropdown.items.statusConflicts',
        'Conflicts'
      )
    case 'Stage at least one file to commit':
      return translate(
        'auto.components.right.sidebar.source.control.dropdown.items.statusNothingStaged',
        'Nothing staged'
      )
    case COMMIT_MESSAGE_REQUIRED_REASON:
      return translate(
        'auto.components.right.sidebar.source.control.dropdown.items.statusNeedsMessage',
        'Needs message'
      )
  }
}

export function localizedCommitCopy(t: Translate = translate): CommitDropdownCopy {
  return {
    commit: t('auto.components.right.sidebar.source.control.dropdown.items.2b8e6595fd', 'Commit'),
    commitStagedChanges: t(
      'auto.components.right.sidebar.source.control.primary.action.ab41fb926b',
      'Commit staged changes'
    ),
    commitPush: t(
      'auto.components.right.sidebar.source.control.dropdown.items.commitPush',
      'Commit & Push'
    ),
    commitForcePush: t(
      'auto.components.right.sidebar.source.control.dropdown.items.commitForcePush',
      'Commit & Force Push'
    ),
    commitSync: t(
      'auto.components.right.sidebar.source.control.dropdown.items.323bb614aa',
      'Commit & Sync'
    ),
    checkingBranchStatus: t(
      'auto.components.right.sidebar.source.control.dropdown.items.checkingBranchStatus',
      'Checking branch status…'
    ),
    checkingPrStatus: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titleCheckingPrStatus',
      'Checking PR status…'
    ),
    prAlreadyMerged: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titlePrAlreadyMerged',
      'PR is already merged'
    ),
    checkOutBranchToPush: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titleCheckOutBranchToPush',
      'Check out a branch before pushing commits'
    ),
    linkedReviewTargetUnavailable: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titleLinkedReviewTargetUnavailable',
      'Linked review branch target is unavailable'
    ),
    publishBranchFirstToPush: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titlePublishBranchFirstToPush',
      'Publish the branch first to push commits'
    ),
    commitAndForcePush: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titleCommitAndForcePush',
      'Commit staged changes and force push with lease'
    ),
    commitAndTryPush: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titleCommitAndTryPush',
      'Commit staged changes and try to push'
    ),
    commitAndPush: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titleCommitAndPush',
      'Commit staged changes and push'
    ),
    checkOutBranchToSync: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titleCheckOutBranchToSync',
      'Check out a branch before syncing commits'
    ),
    publishBranchFirstToSync: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titlePublishBranchFirst',
      'Publish the branch first to sync commits'
    ),
    useCommitAndForcePush: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titleUseForcePush',
      'Use Commit & Force Push — remote only has older copies of local commits'
    ),
    commitThenPullPush: t(
      'auto.components.right.sidebar.source.control.dropdown.items.titleCommitThenPullPush',
      'Commit, then pull and push'
    ),
    commitDisabledReason: localizedCommitDisabledReason,
    commitDisabledStatus: localizedCommitDisabledStatus,
    statusNotPublished: t(
      'auto.components.right.sidebar.source.control.dropdown.items.statusNotPublished',
      'Not published'
    ),
    statusNoBranch: t(
      'auto.components.right.sidebar.source.control.dropdown.items.statusNoBranch',
      'No branch'
    )
  }
}
