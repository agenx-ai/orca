import { Minus, Plus, Trash, Undo2 } from 'lucide-react'
import type { MouseEvent } from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import {
  canDiscardStatusEntry,
  canStageStatusEntry,
  canUnstageStatusEntry
} from '../../../../../shared/source-control/listing/source-control-entry-actions'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import type { EditorGitEntryActions } from './use-editor-git-entry-actions'

type GitEntryButton = {
  key: string
  Icon: typeof Plus
  label: string
  run: () => void
}

/** Stage, Unstage and Discard for one status row, offered as its Source Control row offers them. */
export function EditorGitEntryButtons({
  entry,
  actions,
  variant
}: {
  entry: GitStatusEntry
  actions: Pick<EditorGitEntryActions, 'blockedReason' | 'stage' | 'unstage' | 'requestDiscard'>
  /** Single-file diff title bar or a multi-file diff's file header. */
  variant: 'header' | 'section'
}): React.JSX.Element | null {
  const t = useTranslate()
  const buttons: GitEntryButton[] = []
  if (canDiscardStatusEntry(entry)) {
    buttons.push({
      key: 'discard',
      Icon: entry.area === 'untracked' ? Trash : Undo2,
      label:
        entry.area === 'untracked'
          ? t('auto.components.right.sidebar.SourceControl.11463f7a98', 'Delete untracked file')
          : entry.status === 'deleted'
            ? t('auto.components.right.sidebar.SourceControl.989f3d5e34', 'Restore file')
            : t('auto.components.right.sidebar.SourceControl.d54dd48b0b', 'Discard changes'),
      run: () => actions.requestDiscard(entry)
    })
  }
  if (canStageStatusEntry(entry)) {
    buttons.push({
      key: 'stage',
      Icon: Plus,
      label: t('auto.components.right.sidebar.SourceControl.8cde1a2fb0', 'Stage'),
      run: () => actions.stage(entry)
    })
  }
  if (canUnstageStatusEntry(entry)) {
    buttons.push({
      key: 'unstage',
      Icon: Minus,
      label: t('auto.components.right.sidebar.SourceControl.df5040e3c3', 'Unstage'),
      run: () => actions.unstage(entry)
    })
  }
  if (buttons.length === 0) {
    return null
  }
  // Section headers match their own preview and open buttons, which keep no hover fill.
  const shape = variant === 'header' ? 'p-1 hover:bg-accent' : 'p-0.5'
  const blocked = actions.blockedReason !== null
  return (
    <TooltipProvider>
      {buttons.map(({ key, Icon, label, run }) => (
        <Tooltip key={key}>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={`${shape} rounded text-muted-foreground hover:text-foreground transition-colors flex-shrink-0 ${
                blocked ? 'opacity-50 cursor-not-allowed' : ''
              }`}
              aria-label={label}
              aria-disabled={blocked}
              onClick={(event: MouseEvent) => {
                // Section headers toggle on click; the action must not collapse its section.
                event.stopPropagation()
                if (!blocked) {
                  run()
                }
              }}
            >
              <Icon size={14} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {actions.blockedReason ?? label}
          </TooltipContent>
        </Tooltip>
      ))}
    </TooltipProvider>
  )
}
