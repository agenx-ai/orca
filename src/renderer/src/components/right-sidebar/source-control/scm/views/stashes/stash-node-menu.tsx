import React from 'react'
import { ArchiveRestore, FileDiff, PackageOpen, Trash2 } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import type { GitStashEntry } from '../../../../../../../../shared/git/stash/git-stash'
import type { CommitNodeActions } from '../commits/commit-node-menu'
import type { StashActions } from './use-stash-actions'
import { openAllStashChanges } from './stash-rows'

type Icon = React.ComponentType<{ className?: string }>

function WriteItem({
  icon: ItemIcon,
  label,
  blocked,
  busy,
  destructive,
  onSelect
}: {
  icon: Icon
  label: string
  blocked: string | null
  busy: boolean
  destructive?: boolean
  onSelect: () => void
}): React.JSX.Element {
  return (
    <MenuItemBlockedReason
      reason={blocked}
      label={label}
      side="right"
      render={(props) => (
        <ContextMenuItem
          variant={destructive ? 'destructive' : 'default'}
          disabled={props.disabled || busy}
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

/** A stash row's context menu: Open Changes, Apply, Pop and Drop (confirmed). Writes follow the write gate. */
export function StashNodeMenu({
  entry,
  item,
  actions,
  commitActions
}: {
  entry: GitStashEntry
  item: GitHistoryItem
  actions: StashActions
  commitActions: CommitNodeActions
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ContextMenuContent className="min-w-[180px]">
      <ContextMenuItem onSelect={() => void openAllStashChanges(entry, item, commitActions)}>
        <FileDiff className="size-3.5" />
        {t('sourceControl.views.openChanges', 'Open Changes')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <WriteItem
        icon={ArchiveRestore}
        label={t('sourceControl.views.stashes.apply', 'Apply Stash')}
        blocked={actions.blocked}
        busy={actions.busy}
        onSelect={() => actions.apply(entry, false)}
      />
      <WriteItem
        icon={PackageOpen}
        label={t('sourceControl.views.stashes.pop', 'Pop Stash')}
        blocked={actions.blocked}
        busy={actions.busy}
        onSelect={() => actions.apply(entry, true)}
      />
      <ContextMenuSeparator />
      <WriteItem
        icon={Trash2}
        label={t('sourceControl.views.stashes.drop', 'Drop Stash...')}
        blocked={actions.blocked}
        busy={actions.busy}
        destructive
        onSelect={() => actions.requestDrop(entry)}
      />
    </ContextMenuContent>
  )
}
