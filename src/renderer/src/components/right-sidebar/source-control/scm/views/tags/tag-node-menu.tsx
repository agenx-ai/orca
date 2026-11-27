import React from 'react'
import { ArrowRightLeft, ArrowUp, CloudOff, Trash2 } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import type { GitTagEntry } from '../../../../../../../../shared/git/tags/git-tag'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { scmWriteReason } from '../scm-view-write-rules'
import { useScmViewWriteSupport } from '../use-scm-view-write-support'
import type { TagActions } from './use-tag-actions'

type Icon = React.ComponentType<{ className?: string }>

function WriteItem({
  icon: ItemIcon,
  label,
  blocked,
  busy,
  destructive,
  testId,
  onSelect
}: {
  icon: Icon
  label: string
  blocked: string | null
  busy: boolean
  destructive?: boolean
  testId?: string
  onSelect: () => void
}): React.JSX.Element {
  return (
    <MenuItemBlockedReason
      reason={blocked}
      label={label}
      side="right"
      render={(props) => (
        <ContextMenuItem
          data-testid={testId}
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

/** A tag row's context menu: Switch to the tag (detached), Push, Delete (confirmed). Writes follow the write gate. */
export function TagNodeMenu({
  tag,
  repo,
  actions
}: {
  tag: GitTagEntry
  repo: ScmRepo
  actions: TagActions
}): React.JSX.Element {
  const t = useTranslate()
  const support = useScmViewWriteSupport(repo)
  const pushBlocked = scmWriteReason(support.gateReason, support.refActions, support.upgrade)
  const remoteDeleteBlocked = scmWriteReason(
    support.gateReason,
    support.refActionsV2,
    support.upgrade
  )
  return (
    <ContextMenuContent className="min-w-[180px]">
      <WriteItem
        icon={ArrowRightLeft}
        label={t('sourceControl.views.tags.switch', 'Switch to Tag')}
        blocked={actions.switchBlocked(tag)}
        busy={actions.busy}
        onSelect={() => actions.switchTo(tag)}
      />
      <WriteItem
        icon={ArrowUp}
        label={t('sourceControl.views.tags.push', 'Push Tag')}
        blocked={pushBlocked}
        busy={actions.busy}
        testId="scm-tag-menu-push"
        onSelect={() => actions.push(tag)}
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
      <WriteItem
        icon={CloudOff}
        label={t('sourceControl.views.tags.deleteRemote', 'Delete Remote Tag…')}
        blocked={remoteDeleteBlocked}
        busy={actions.busy}
        destructive
        testId="scm-tag-menu-delete-remote"
        onSelect={() => actions.removeRemote(tag)}
      />
    </ContextMenuContent>
  )
}
