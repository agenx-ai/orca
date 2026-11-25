import React from 'react'
import { ArrowRightLeft, Trash2 } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import type { GitTagEntry } from '../../../../../../../../shared/git/tags/git-tag'
import type { TagActions } from './use-tag-actions'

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

/** A tag row's context menu: Switch to the tag (detached) and Delete (confirmed). Writes follow the write gate. */
export function TagNodeMenu({
  tag,
  actions
}: {
  tag: GitTagEntry
  actions: TagActions
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ContextMenuContent className="min-w-[180px]">
      <WriteItem
        icon={ArrowRightLeft}
        label={t('sourceControl.views.tags.switch', 'Switch to Tag')}
        blocked={actions.switchBlocked(tag)}
        busy={actions.busy}
        onSelect={() => actions.switchTo(tag)}
      />
      <ContextMenuSeparator />
      <WriteItem
        icon={Trash2}
        label={t('sourceControl.views.tags.delete', 'Delete Tag...')}
        blocked={actions.blocked}
        busy={actions.busy}
        destructive
        onSelect={() => actions.requestDelete(tag)}
      />
    </ContextMenuContent>
  )
}
