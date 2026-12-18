import type React from 'react'
import { List, ListTree, MessageSquare, RefreshCw, Settings2 } from 'lucide-react'
import type { SourceControlViewMode } from '../../../../../../shared/ui-chrome/ui-chrome-types'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'

export type SourceControlBranchCompareMenuActions = {
  onChangeBaseRef: () => void
  onRefreshBranchCompare: () => void
  branchCompareRefreshDisabled: boolean
  diffCommentCount: number
  onExpandNotes: () => void
}

export function SourceControlViewModeMenuItem({
  mode,
  disabled,
  onToggle
}: {
  mode: SourceControlViewMode
  disabled: boolean
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DropdownMenuItem disabled={disabled} onSelect={onToggle}>
      {mode === 'tree' ? <List className="size-3.5" /> : <ListTree className="size-3.5" />}
      {mode === 'tree'
        ? t('auto.components.right.sidebar.SourceControl.a91f8e2b01', 'View as list')
        : t('auto.components.right.sidebar.SourceControl.b82e9f3c12', 'View as tree')}
    </DropdownMenuItem>
  )
}

export function SourceControlBranchCompareMenuItems({
  actions
}: {
  actions: SourceControlBranchCompareMenuActions
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <DropdownMenuItem onSelect={actions.onChangeBaseRef}>
        <Settings2 className="size-3.5" />
        {t('auto.components.right.sidebar.SourceControl.476b77745b', 'Change Base Ref')}…
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={actions.branchCompareRefreshDisabled}
        onSelect={actions.onRefreshBranchCompare}
      >
        <RefreshCw className="size-3.5" />
        {t('auto.components.right.sidebar.SourceControl.ed34038d0d', 'Refresh branch compare')}
      </DropdownMenuItem>
      {actions.diffCommentCount > 0 ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={actions.onExpandNotes}>
            <MessageSquare className="size-3.5" />
            {t('auto.components.right.sidebar.SourceControl.cc474e0b8c', 'Notes')}
            <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">
              {actions.diffCommentCount}
            </span>
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  )
}
