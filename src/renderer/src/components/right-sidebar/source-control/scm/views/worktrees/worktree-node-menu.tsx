import type React from 'react'
import { Copy, FolderOpen, FolderSearch } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import { getRevealInFileManagerLabel } from '@/lib/files/os-open/reveal-in-file-manager'

export type WorktreeNodeActions = {
  /** Null when the worktree is neither a repository of this workspace nor an Orca workspace. */
  open: (() => void) | null
  /** Null when the row's path is the repository's Git directory, not a checkout. */
  copyPath: (() => void) | null
  /** Null when this computer cannot show the path in its file manager. */
  reveal: (() => void) | null
}

/** Right-click menu of a worktree row: Open, Copy Path and Reveal. Worktrees are created through Orca's workspace flow. */
export function WorktreeNodeMenu({
  actions,
  openBlockedReason
}: {
  actions: WorktreeNodeActions
  openBlockedReason: string
}): React.JSX.Element {
  const t = useTranslate()
  const openLabel = t('sourceControl.views.worktrees.open', 'Open Worktree')
  const copyLabel = t('sourceControl.views.worktrees.copyPath', 'Copy Path')
  return (
    <ContextMenuContent className="w-56" data-testid="scm-worktree-menu">
      <MenuItemBlockedReason
        reason={actions.open ? null : openBlockedReason}
        label={openLabel}
        side="right"
        render={(props) => (
          <ContextMenuItem
            data-testid="scm-worktree-menu-open"
            disabled={props.disabled}
            aria-label={props['aria-label']}
            onSelect={() => actions.open?.()}
          >
            <FolderOpen className="size-3.5" />
            {openLabel}
          </ContextMenuItem>
        )}
      />
      <ContextMenuSeparator />
      <MenuItemBlockedReason
        reason={
          actions.copyPath
            ? null
            : t(
                'sourceControl.views.worktrees.noCheckoutPath',
                'Git records only this repository’s Git directory, not where its main checkout is.'
              )
        }
        label={copyLabel}
        side="right"
        render={(props) => (
          <ContextMenuItem
            data-testid="scm-worktree-menu-copy-path"
            disabled={props.disabled}
            aria-label={props['aria-label']}
            onSelect={() => actions.copyPath?.()}
          >
            <Copy className="size-3.5" />
            {copyLabel}
          </ContextMenuItem>
        )}
      />
      {actions.reveal ? (
        <ContextMenuItem onSelect={actions.reveal}>
          <FolderSearch className="size-3.5" />
          {getRevealInFileManagerLabel(t)}
        </ContextMenuItem>
      ) : null}
    </ContextMenuContent>
  )
}
