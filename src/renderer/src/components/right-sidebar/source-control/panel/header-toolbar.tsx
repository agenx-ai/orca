import type React from 'react'
import type { GitBranchCompareSummary } from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { SourceControlViewMode } from '../../../../../../shared/ui-chrome/ui-chrome-types'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { PrimaryAction } from '../review/source-control-primary-action-types'
import {
  HostedReviewToolbarLink,
  CreatePrHeaderButton,
  SuppressedGitHubPRToolbar
} from './header-review-actions'

type SourceControlReviewControlProps = {
  hostedReview: HostedReviewInfo | null
  suppressedGitHubPRNumber: number | null
  visibleCreatePrHeaderAction: PrimaryAction | null
  isCreatePrIntentInFlight: boolean
  isCreatingPr: boolean
  onCreatePrHeaderClick: () => void
  onOpenHostedReviewInChecks: () => void
  onRelinkSuppressedGitHubPR: () => void
}

/** Linked review link, suppressed-PR relink, or Create PR; null when none applies. */
export function renderSourceControlReviewControl({
  hostedReview,
  suppressedGitHubPRNumber,
  visibleCreatePrHeaderAction,
  isCreatePrIntentInFlight,
  isCreatingPr,
  onCreatePrHeaderClick,
  onOpenHostedReviewInChecks,
  onRelinkSuppressedGitHubPR
}: SourceControlReviewControlProps): React.JSX.Element | null {
  if (hostedReview) {
    return (
      <HostedReviewToolbarLink
        review={hostedReview}
        onOpenHostedReviewInChecks={onOpenHostedReviewInChecks}
      />
    )
  }
  if (suppressedGitHubPRNumber !== null) {
    return (
      <SuppressedGitHubPRToolbar
        number={suppressedGitHubPRNumber}
        onRelink={onRelinkSuppressedGitHubPR}
      />
    )
  }
  return visibleCreatePrHeaderAction ? (
    <CreatePrHeaderButton
      action={visibleCreatePrHeaderAction}
      isCreatePrIntentInFlight={isCreatePrIntentInFlight}
      isCreatingPr={isCreatingPr}
      onClick={onCreatePrHeaderClick}
    />
  ) : null
}

export function shouldShowSourceControlCompareUnavailableCard(
  summary: GitBranchCompareSummary | null | undefined,
  hasUncommittedEntries: boolean,
  hasBranchEntries: boolean,
  hasFilter: boolean
): boolean {
  if (!summary || summary.status === 'loading' || summary.status === 'ready' || hasFilter) {
    return false
  }
  return !hasUncommittedEntries && !hasBranchEntries
}

export function getNextSourceControlViewMode(mode: SourceControlViewMode): SourceControlViewMode {
  return mode === 'list' ? 'tree' : 'list'
}
