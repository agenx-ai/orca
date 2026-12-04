import type React from 'react'
import {
  ArrowRightLeft,
  ArrowUp,
  GitCompare,
  GitCompareArrows,
  GitMerge,
  GitPullRequestArrow,
  CloudOff,
  PenLine,
  Trash2
} from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmWriteGate } from '../../repos/scm-write-gate'
import {
  branchPushPlan,
  branchWriteReasons,
  scmWriteReason,
  upstreamRemoteBranch
} from '../scm-view-write-rules'
import { useScmViewWriteSupport } from '../use-scm-view-write-support'
import { branchPushBlockedReason } from './scm-branch-push'

type Icon = React.ComponentType<{ className?: string }>

export type BranchNodeActions = {
  switchTo: (branch: GitHistoryItemRef) => void
  compareWithHead: (branch: GitHistoryItemRef) => void
  compareWithUpstream: (branch: GitHistoryItemRef, upstream: string) => void
  compareWith: (branch: GitHistoryItemRef) => void
  merge: (branch: GitHistoryItemRef) => void
  rebase: (branch: GitHistoryItemRef) => void
  push: (branch: GitHistoryItemRef) => void
  fetchBranch: (remote: string, remoteBranch: string, branch?: string) => void
  rename: (branch: GitHistoryItemRef) => void
  /** Asks to confirm, then deletes (and asks again before force-deleting an unmerged branch). */
  remove: (branch: GitHistoryItemRef) => void
  /** Asks to confirm, then deletes the branch's upstream on its remote. */
  removeRemote: (branch: GitHistoryItemRef) => void
  /** A switch is running; another waits for it. */
  switchBusy: boolean
  /** A merge, rebase, push, rename or delete is running; others wait for it. */
  writeBusy: boolean
  /** Set when the host cannot compare branches. */
  compareBlockedReason: string | null
}

function MenuItem({
  icon: ItemIcon,
  label,
  reason,
  disabled,
  destructive,
  onSelect,
  testId
}: {
  icon: Icon
  label: string
  reason: string | null
  disabled?: boolean
  destructive?: boolean
  onSelect: () => void
  testId?: string
}): React.JSX.Element {
  return (
    <MenuItemBlockedReason
      reason={reason}
      label={label}
      side="right"
      render={(props) => (
        <ContextMenuItem
          data-testid={testId}
          variant={destructive ? 'destructive' : 'default'}
          disabled={props.disabled || disabled}
          aria-label={props['aria-label']}
          onSelect={onSelect}
        >
          <ItemIcon className="size-3.5" />
          {label}
        </ContextMenuItem>
      )}
    />
  )
}

/** Why Push is off for `branch`: the gate, a host without ref actions, then an upstream pushRef cannot reach. */
export function useBranchPushReason(repo: ScmRepo, branch: GitHistoryItemRef): string | null {
  const t = useTranslate()
  return branchWriteReasons(useScmViewWriteSupport(repo), {
    occupied: null,
    pushBlocked: branchPushBlockedReason(t, branchPushPlan(branch))
  }).push
}

/**
 * Right-click menu of a local branch row: Switch, Merge and Rebase (other branches), Push, the
 * comparisons, then Rename and Delete (other branches).
 */
export function BranchNodeMenu({
  branch,
  current,
  repo,
  actions
}: {
  branch: GitHistoryItemRef
  current: boolean
  repo: ScmRepo
  actions: BranchNodeActions
}): React.JSX.Element {
  const t = useTranslate()
  const gate = useScmWriteGate()
  const occupied =
    branch.worktreePath && !current
      ? t('sourceControl.views.branches.inWorktree', 'Checked out in another worktree')
      : null
  const support = useScmViewWriteSupport(repo)
  const reasons = branchWriteReasons(support, {
    occupied,
    pushBlocked: branchPushBlockedReason(t, branchPushPlan(branch))
  })
  const remoteBranch = upstreamRemoteBranch(branch)
  const upstream = branch.upstream && !branch.upstream.gone ? branch.upstream.name : null
  const busy = actions.writeBusy
  return (
    <ContextMenuContent className="w-60" data-testid="scm-branch-menu">
      {current ? null : (
        <>
          <MenuItem
            icon={ArrowRightLeft}
            label={t('sourceControl.views.branches.switch', 'Switch to Branch')}
            reason={gate.reason ?? occupied}
            disabled={actions.switchBusy}
            testId="scm-branch-menu-switch"
            onSelect={() => {
              if (gate.writable) {
                actions.switchTo(branch)
              }
            }}
          />
          <ContextMenuSeparator />
          <MenuItem
            icon={GitMerge}
            label={t('sourceControl.views.branches.merge', 'Merge Branch into Current Branch')}
            reason={reasons.merge}
            disabled={busy}
            testId="scm-branch-menu-merge"
            onSelect={() => actions.merge(branch)}
          />
          <MenuItem
            icon={GitPullRequestArrow}
            label={t('sourceControl.views.branches.rebase', 'Rebase Current Branch onto Branch')}
            reason={reasons.rebase}
            disabled={busy}
            testId="scm-branch-menu-rebase"
            onSelect={() => actions.rebase(branch)}
          />
          <ContextMenuSeparator />
        </>
      )}
      <MenuItem
        icon={ArrowUp}
        label={t('sourceControl.views.branches.push', 'Push Branch')}
        reason={reasons.push}
        disabled={busy}
        testId="scm-branch-menu-push"
        onSelect={() => actions.push(branch)}
      />
      <ContextMenuSeparator />
      {current ? null : (
        <MenuItem
          icon={GitCompare}
          label={t('sourceControl.views.branches.compareWithHead', 'Compare with HEAD')}
          reason={actions.compareBlockedReason}
          testId="scm-branch-menu-compare-head"
          onSelect={() => actions.compareWithHead(branch)}
        />
      )}
      {upstream ? (
        <MenuItem
          icon={GitCompare}
          label={t('sourceControl.views.branches.compareWithUpstream', 'Compare with Upstream')}
          reason={actions.compareBlockedReason}
          onSelect={() => actions.compareWithUpstream(branch, upstream)}
        />
      ) : null}
      <MenuItem
        icon={GitCompareArrows}
        label={t('sourceControl.views.branches.compareWith', 'Compare with…')}
        reason={actions.compareBlockedReason}
        onSelect={() => actions.compareWith(branch)}
      />
      <ContextMenuSeparator />
      <MenuItem
        icon={PenLine}
        label={t('sourceControl.views.branches.rename', 'Rename Branch…')}
        reason={reasons.rename}
        disabled={busy}
        testId="scm-branch-menu-rename"
        onSelect={() => actions.rename(branch)}
      />
      {current ? null : (
        <MenuItem
          icon={Trash2}
          label={t('sourceControl.views.branches.delete', 'Delete Branch…')}
          reason={reasons.delete}
          disabled={busy}
          destructive
          testId="scm-branch-menu-delete"
          onSelect={() => actions.remove(branch)}
        />
      )}
      {remoteBranch ? (
        <MenuItem
          icon={CloudOff}
          label={t('sourceControl.views.remotes.deleteBranch', 'Delete Remote Branch…')}
          reason={scmWriteReason(support.gateReason, support.refActionsV2, support.upgrade)}
          disabled={busy}
          destructive
          testId="scm-branch-menu-delete-remote"
          onSelect={() => actions.removeRemote(branch)}
        />
      ) : null}
    </ContextMenuContent>
  )
}
