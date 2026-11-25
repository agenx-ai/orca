import type React from 'react'
import { ArrowRightLeft, GitCompare, GitCompareArrows } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import { useScmWriteGate } from '../../repos/scm-write-gate'

type Icon = React.ComponentType<{ className?: string }>

export type BranchNodeActions = {
  switchTo: (branch: GitHistoryItemRef) => void
  compareWithHead: (branch: GitHistoryItemRef) => void
  compareWithUpstream: (branch: GitHistoryItemRef, upstream: string) => void
  compareWith: (branch: GitHistoryItemRef) => void
  /** A switch is running; another waits for it. */
  switchBusy: boolean
  /** Set when the host cannot compare branches. */
  compareBlockedReason: string | null
}

function MenuItem({
  icon: ItemIcon,
  label,
  reason,
  disabled,
  onSelect,
  testId
}: {
  icon: Icon
  label: string
  reason: string | null
  disabled?: boolean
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

/** Right-click menu of a local branch row: Switch, then the comparisons. */
export function BranchNodeMenu({
  branch,
  current,
  actions
}: {
  branch: GitHistoryItemRef
  current: boolean
  actions: BranchNodeActions
}): React.JSX.Element {
  const t = useTranslate()
  const gate = useScmWriteGate()
  const occupied = branch.worktreePath
    ? t('sourceControl.views.branches.inWorktree', 'Checked out in another worktree')
    : null
  const upstream = branch.upstream && !branch.upstream.gone ? branch.upstream.name : null
  return (
    <ContextMenuContent className="w-56" data-testid="scm-branch-menu">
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
            icon={GitCompare}
            label={t('sourceControl.views.branches.compareWithHead', 'Compare with HEAD')}
            reason={actions.compareBlockedReason}
            testId="scm-branch-menu-compare-head"
            onSelect={() => actions.compareWithHead(branch)}
          />
        </>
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
    </ContextMenuContent>
  )
}
