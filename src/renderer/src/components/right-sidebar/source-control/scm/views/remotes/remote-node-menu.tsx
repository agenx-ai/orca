import type React from 'react'
import { ArrowDownToLine, Scissors, Trash2 } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import type { GitRemoteEntry } from '../../../../../../../../shared/git/remotes/git-remote-entry'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmWriteGate } from '../../repos/scm-write-gate'
import { scmWriteReason } from '../scm-view-write-rules'
import { useScmViewWriteSupport } from '../use-scm-view-write-support'

type Icon = React.ComponentType<{ className?: string }>

export type RemoteNodeActions = {
  fetch: (remote: GitRemoteEntry) => void
  fetchBranch: (remote: string, branch: string) => void
  /** Deletes the remote-tracking branches the remote no longer has. */
  prune: (remote: GitRemoteEntry) => void
  /** Asks to confirm, then removes. */
  remove: (remote: GitRemoteEntry) => void
  /** Asks to confirm, then deletes `branch` on the remote. */
  deleteBranch: (remote: string, branch: string) => void
  /** A remote write is running; others wait for it. */
  busy: boolean
}

function MenuItem({
  icon: ItemIcon,
  label,
  reason,
  disabled,
  variant,
  testId,
  onSelect
}: {
  icon: Icon
  label: string
  reason: string | null
  disabled: boolean
  variant?: 'destructive'
  testId: string
  onSelect: () => void
}): React.JSX.Element {
  return (
    <MenuItemBlockedReason
      reason={reason}
      label={label}
      side="right"
      render={(props) => (
        <ContextMenuItem
          data-testid={testId}
          variant={variant}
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

/** Right-click menu of a remote row: Fetch and Prune, then Remove. */
export function RemoteNodeMenu({
  remote,
  repo,
  actions
}: {
  remote: GitRemoteEntry
  repo: ScmRepo
  actions: RemoteNodeActions
}): React.JSX.Element {
  const t = useTranslate()
  const gate = useScmWriteGate()
  const support = useScmViewWriteSupport(repo)
  const pruneReason = scmWriteReason(support.gateReason, support.refActions, support.upgrade)
  return (
    <ContextMenuContent className="w-56" data-testid="scm-remote-menu">
      <MenuItem
        icon={ArrowDownToLine}
        label={t('sourceControl.views.remotes.fetch', 'Fetch')}
        reason={gate.reason}
        disabled={actions.busy}
        testId="scm-remote-menu-fetch"
        onSelect={() => {
          if (gate.writable) {
            actions.fetch(remote)
          }
        }}
      />
      <MenuItem
        icon={Scissors}
        label={t('sourceControl.views.remotes.prune', 'Prune')}
        reason={pruneReason}
        disabled={actions.busy}
        testId="scm-remote-menu-prune"
        onSelect={() => {
          if (pruneReason === null) {
            actions.prune(remote)
          }
        }}
      />
      <ContextMenuSeparator />
      <MenuItem
        icon={Trash2}
        label={t('sourceControl.views.remotes.remove', 'Remove Remote…')}
        reason={gate.reason}
        disabled={actions.busy}
        variant="destructive"
        testId="scm-remote-menu-remove"
        onSelect={() => {
          if (gate.writable) {
            actions.remove(remote)
          }
        }}
      />
    </ContextMenuContent>
  )
}

/** Right-click menu of a remote branch row: Delete Remote Branch (confirmed). */
export function RemoteBranchNodeMenu({
  remote,
  branch,
  repo,
  actions
}: {
  remote: string
  /** The branch's name on the remote, from its fetch refspecs; null when they do not name one. */
  branch: string | null
  repo: ScmRepo
  actions: RemoteNodeActions
}): React.JSX.Element {
  const t = useTranslate()
  const support = useScmViewWriteSupport(repo)
  const reason =
    scmWriteReason(support.gateReason, support.refActionsV2, support.upgrade) ??
    (branch === null
      ? t(
          'sourceControl.views.remotes.deleteBranchUnresolved',
          "{{remote}}'s fetch refspecs do not name one branch for this ref; delete it from a terminal.",
          { remote }
        )
      : null)
  return (
    <ContextMenuContent className="w-56" data-testid="scm-remote-branch-menu">
      <MenuItem
        icon={Trash2}
        label={t('sourceControl.views.remotes.deleteBranch', 'Delete Remote Branch…')}
        reason={reason}
        disabled={actions.busy}
        variant="destructive"
        testId="scm-remote-branch-menu-delete"
        onSelect={() => {
          if (reason === null && branch !== null) {
            actions.deleteBranch(remote, branch)
          }
        }}
      />
    </ContextMenuContent>
  )
}
