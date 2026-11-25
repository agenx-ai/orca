import { ImeInput } from '@/lib/text-input/ime/ime-text-field'
import React, { useEffect, useRef } from 'react'
import { Search, X } from 'lucide-react'
import type { GitBranchCompareSummary } from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { SourceControlViewMode } from '../../../../../../shared/ui-chrome/ui-chrome-types'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { PrimaryAction } from '../review/source-control-primary-action-types'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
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
  compact: boolean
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
  onRelinkSuppressedGitHubPR,
  compact
}: SourceControlReviewControlProps): React.JSX.Element | null {
  if (hostedReview) {
    return (
      <HostedReviewToolbarLink
        review={hostedReview}
        compact={compact}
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

export function SourceControlFilterToggle({
  filterQuery,
  filterExpanded,
  compact,
  onFilterExpandedChange
}: {
  filterQuery: string
  filterExpanded: boolean
  /** Compact toggles also collapse the row they opened. */
  compact: boolean
  onFilterExpandedChange: (expanded: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const normalizedFilter = filterQuery.trim()
  const title = normalizedFilter
    ? t('auto.components.right.sidebar.SourceControl.c8e4a1f902', 'Filter: {{value0}}', {
        value0: filterQuery
      })
    : t('auto.components.right.sidebar.SourceControl.b3c8f1a902', 'Filter files by name')
  return (
    <button
      type="button"
      data-testid="source-control-filter-toggle"
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
        compact ? 'size-6' : 'size-7',
        (normalizedFilter || (compact && filterExpanded)) && 'bg-muted text-foreground'
      )}
      onClick={() => onFilterExpandedChange(!(compact && filterExpanded))}
      aria-label={title}
      title={title}
      aria-expanded={compact ? filterExpanded : false}
    >
      <Search className="size-3.5" />
      {normalizedFilter ? (
        <span className="absolute right-1 top-1 size-1.5 rounded-full bg-foreground" />
      ) : null}
    </button>
  )
}

/** Mounted only while expanded, so mounting focuses and selects the query. */
export function SourceControlFilterRow({
  filterQuery,
  onFilterQueryChange,
  onFilterExpandedChange
}: {
  filterQuery: string
  onFilterQueryChange: (value: string) => void
  onFilterExpandedChange: (expanded: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const filterInputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    filterInputRef.current?.focus()
    filterInputRef.current?.select()
  }, [])
  return (
    <>
      {/* Give expanded search the row so PR links and overflow controls do not squeeze typing. */}
      <div className="flex min-w-0 w-full flex-1 items-center gap-1.5">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <ImeInput
          ref={filterInputRef}
          data-testid="source-control-filter-input"
          type="text"
          value={filterQuery}
          onChange={(event) => onFilterQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              onFilterExpandedChange(false)
            }
          }}
          placeholder={t('auto.components.right.sidebar.SourceControl.c35baf2f1e', 'Filter files…')}
          className="min-w-0 w-full flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
          aria-label={t('auto.components.right.sidebar.SourceControl.c35baf2f1e', 'Filter files…')}
        />
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
        aria-label={t(
          'auto.components.right.sidebar.SourceControl.d4f8c2a901',
          'Clear and close filter'
        )}
        title={t(
          'auto.components.right.sidebar.SourceControl.d4f8c2a901',
          'Clear and close filter'
        )}
        onClick={() => {
          onFilterQueryChange('')
          onFilterExpandedChange(false)
        }}
      >
        <X className="size-3.5" />
      </Button>
    </>
  )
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
