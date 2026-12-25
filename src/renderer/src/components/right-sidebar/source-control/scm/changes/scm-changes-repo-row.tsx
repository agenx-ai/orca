import React from 'react'
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  GitBranch,
  MoreHorizontal,
  RefreshCw
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ScmRepoStatusBarModel } from '../../../../status-bar/use-scm-repo-status-bar'
import { SourceControlBranchPicker } from '../../branches/SourceControlBranchPicker'
import { SourceControlBranchCompareMenuItems } from '../../panel/header-overflow-menu'
import { useScmWriteGate } from '../repos/scm-write-gate'
import type { ScmRepo } from '../repos/scm-repo-types'
import { useScmRepoSummary } from '../repos/use-scm-repo-summary'
import { useScmRepoCopyStatus } from './use-scm-repo-copy-status'
import type { ScmChangesModel } from './use-scm-changes-model'

const ROW_BUTTON =
  'inline-flex h-5 shrink-0 items-center gap-0.5 rounded-sm px-1 text-[11px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50'
const REVEAL = 'opacity-0 group-hover/scm-repo:opacity-100 group-focus-within/scm-repo:opacity-100'

/**
 * A repository node in the multi-repo Changes pane: VS Code's name, branch, sync and actions.
 * A collapsed node's body is frozen, so its controls read the live store; actions that need the
 * body expand the node first.
 */
export function ScmChangesRepoRow({
  repo,
  model,
  statusBar,
  expanded,
  onToggle,
  onExpand,
  onRefresh,
  slotRef
}: {
  repo: ScmRepo
  model: ScmChangesModel
  statusBar: ScmRepoStatusBarModel
  expanded: boolean
  onToggle: () => void
  onExpand: () => void
  onRefresh: () => void
  /** Receives the review control the body portals into the row. */
  slotRef: (element: HTMLSpanElement | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { writable, reason } = useScmWriteGate()
  const summary = useScmRepoSummary(repo)
  const copyStatus = useScmRepoCopyStatus(repo)
  const Chevron = expanded ? ChevronDown : ChevronRight
  const syncBusy = statusBar.busyKind !== null
  const remoteBusy = syncBusy || model.isRemoteOperationActive
  const branchLabel = summary.detached ? (summary.head?.slice(0, 8) ?? '') : (summary.branch ?? '')
  const sync = statusBar.view?.sync ?? null
  const primary = model.primaryAction
  // Collapsed, the button opens the node so the message it commits is in view.
  const canCommit = expanded
    ? primary.kind === 'commit' && !primary.disabled
    : writable && summary.changeCount > 0 && summary.conflictCount === 0
  const commitLabel = t('sourceControl.repositories.commit', 'Commit')
  const syncLabel =
    sync?.action === 'publish'
      ? t('sourceControl.repositories.publishBranch', 'Publish Branch')
      : sync?.action === 'force_push'
        ? t('auto.components.right.sidebar.source.control.primary.action.390abeab93', 'Force Push')
        : t('sourceControl.repositories.syncChanges', 'Synchronize Changes')
  const SyncIcon =
    sync?.action === 'publish' ? CloudUpload : sync?.action === 'force_push' ? ArrowUp : RefreshCw
  const branchButton = (
    <button
      type="button"
      disabled={!writable}
      title={reason ?? undefined}
      aria-label={t('sourceControl.branchPicker.switch', 'Switch branch: {{branch}}', {
        branch: branchLabel
      })}
      className={cn(ROW_BUTTON, 'min-w-0')}
    >
      <GitBranch className="size-3 shrink-0" />
      <span className="truncate">{branchLabel}</span>
    </button>
  )
  const expandThen = (action: () => void) => () => {
    onExpand()
    action()
  }

  return (
    <div
      data-testid="scm-changes-repo-row"
      data-repo={repo.name}
      className="group/scm-repo flex h-5.5 min-w-0 items-center gap-0.5 pr-1 hover:bg-accent/40"
    >
      <button
        type="button"
        aria-expanded={expanded}
        title={[repo.pathLabel, repo.hostLabel].filter(Boolean).join(' · ')}
        className="flex h-full min-w-0 shrink items-center gap-0.5 pl-0.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={onToggle}
      >
        <Chevron className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate text-xs font-semibold text-foreground">{repo.name}</span>
      </button>
      {branchLabel ? (
        model.gitIdentityDisplay?.kind === 'branch' && model.activeRepoTarget ? (
          <SourceControlBranchPicker model={model} status={copyStatus} trigger={branchButton} />
        ) : (
          <span className="min-w-0 truncate px-1 text-[11px] text-muted-foreground">
            {branchLabel}
          </span>
        )
      ) : null}
      {sync ? (
        <button
          type="button"
          className={ROW_BUTTON}
          disabled={!writable || !statusBar.canWrite || syncBusy || sync.blockedReason !== null}
          title={
            reason ??
            (sync.blockedReason
              ? t('sourceControl.changes.noRemote', 'No remote is configured for this repository.')
              : syncLabel)
          }
          aria-label={syncLabel}
          onClick={statusBar.runSync}
        >
          <SyncIcon className={cn('size-3', syncBusy && 'animate-spin')} />
          {sync.counts ? <span className="tabular-nums">{sync.counts}</span> : null}
        </button>
      ) : null}
      <span className="min-w-0 flex-1" aria-hidden="true" />
      <span ref={slotRef} className="flex min-w-0 shrink items-center" />
      <span className={cn('flex shrink-0 items-center gap-0.5', REVEAL)}>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="size-5"
          disabled={!canCommit}
          title={expanded && primary.kind === 'commit' ? primary.title : commitLabel}
          aria-label={commitLabel}
          onClick={expanded ? model.handlePrimaryClick : onExpand}
        >
          <Check className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="size-5"
          title={t('sourceControl.changes.refresh', 'Refresh')}
          aria-label={t('sourceControl.changes.refresh', 'Refresh')}
          onClick={onRefresh}
        >
          <RefreshCw className="size-3.5" />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-5"
              aria-label={t('sourceControl.panes.moreActions', 'More actions')}
            >
              <MoreHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[180px]">
            {(['pull', 'push', 'fetch'] as const).map((kind) => (
              <DropdownMenuItem
                key={kind}
                disabled={!writable || remoteBusy}
                onSelect={() => model.handleActionInvoke(kind)}
              >
                {kind === 'pull'
                  ? t('sourceControl.repositories.pull', 'Pull')
                  : kind === 'push'
                    ? t('sourceControl.repositories.push', 'Push')
                    : t('sourceControl.repositories.fetch', 'Fetch')}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <SourceControlBranchCompareMenuItems
              actions={{
                onChangeBaseRef: expandThen(() => model.setBaseRefDialogOpen(true)),
                onRefreshBranchCompare: expandThen(() => void model.refreshBranchCompare()),
                branchCompareRefreshDisabled:
                  !model.branchSummary || model.branchSummary.status === 'loading',
                diffCommentCount: model.diffCommentCount,
                onExpandNotes: expandThen(() => model.setDiffCommentsExpanded(true))
              }}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </div>
  )
}
