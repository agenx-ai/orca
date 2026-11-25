import type React from 'react'
import { ArrowDownToLine, Trash2 } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import type { GitRemoteEntry } from '../../../../../../../../shared/git/remotes/git-remote-entry'
import { useScmWriteGate } from '../../repos/scm-write-gate'

type Icon = React.ComponentType<{ className?: string }>

export type RemoteNodeActions = {
  fetch: (remote: GitRemoteEntry) => void
  /** Asks to confirm, then removes. */
  remove: (remote: GitRemoteEntry) => void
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

/** Right-click menu of a remote row: Fetch, then Remove. */
export function RemoteNodeMenu({
  remote,
  actions
}: {
  remote: GitRemoteEntry
  actions: RemoteNodeActions
}): React.JSX.Element {
  const t = useTranslate()
  const gate = useScmWriteGate()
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
