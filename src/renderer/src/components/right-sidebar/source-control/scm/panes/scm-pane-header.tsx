import React, { useState } from 'react'
import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'

// VS Code reveals pane actions while the pane is hovered or holds focus; an open menu keeps them.
// Gate hiding behind `can-hover` so touch devices without hover keep actions reachable.
const REVEAL_CLASS =
  'can-hover:opacity-0 group-focus-within/scm-pane:opacity-100 group-hover/scm-pane:opacity-100'
// VS Code's view titles: on hover-capable devices the actions take no room until revealed, an open
// menu keeps them, and they stay focusable while folded; non-hover devices keep them shown.
const REVEAL_ROOM_CLASS = [
  'can-hover:max-w-0 can-hover:overflow-clip can-hover:opacity-0',
  'group-focus-within/scm-pane:max-w-none group-focus-within/scm-pane:overflow-visible group-focus-within/scm-pane:opacity-100',
  'group-hover/scm-pane:max-w-none group-hover/scm-pane:overflow-visible group-hover/scm-pane:opacity-100',
  'has-[[aria-expanded=true]]:max-w-none has-[[aria-expanded=true]]:overflow-visible has-[[aria-expanded=true]]:opacity-100'
].join(' ')

export function ScmPaneHeader({
  title,
  description,
  collapsed,
  bodyId,
  first,
  actions,
  persistentActions,
  menu,
  hideActionsUntilRevealed = false,
  onToggleCollapsed
}: {
  title: React.ReactNode
  description?: React.ReactNode
  collapsed: boolean
  bodyId: string
  first: boolean
  /** Shown while the pane is hovered or holds focus, and only when expanded. */
  actions?: React.ReactNode
  /** Shown collapsed or not; folded with the others under `hideActionsUntilRevealed`. */
  persistentActions?: React.ReactNode
  /** DropdownMenuContent children for the "…" button. */
  menu: React.ReactNode
  /**
   * Every action, persistent ones and "…" included, takes no room until the pane is hovered or
   * focused, so the title and description show in full; the title is never truncated.
   */
  hideActionsUntilRevealed?: boolean
  onToggleCollapsed: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [menuOpen, setMenuOpen] = useState(false)
  const moreLabel = t('sourceControl.panes.moreActions', 'More actions')
  const Chevron = collapsed ? ChevronRight : ChevronDown
  const reveal = menuOpen ? 'opacity-100' : REVEAL_CLASS
  const moreMenu = (
    <DropdownMenu onOpenChange={setMenuOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              reveal={menuOpen || hideActionsUntilRevealed ? 'pinned' : 'scm-pane'}
              className="size-5"
              aria-label={moreLabel}
            >
              <MoreHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {moreLabel}
        </TooltipContent>
      </Tooltip>
      {/* Keep the right-edge menu below the fixed 36px .window-controls bar (z-index 9999). */}
      <DropdownMenuContent
        align="end"
        collisionPadding={{ top: 44, bottom: 8, left: 8, right: 8 }}
        className="min-w-[180px]"
      >
        {menu}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <div
      data-scm-pane-header=""
      className={cn(
        'flex h-5.5 shrink-0 items-center gap-0.5 pr-1 text-muted-foreground',
        !first && 'border-t border-border'
      )}
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-controls={bodyId}
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-0.5 pl-0.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={onToggleCollapsed}
      >
        <Chevron className="size-4 shrink-0" />
        <span
          data-scm-pane-title=""
          className={cn(
            'truncate text-2xs font-semibold tracking-wider uppercase text-foreground',
            hideActionsUntilRevealed ? 'shrink-0' : 'min-w-0'
          )}
        >
          {title}
        </span>
        {description ? (
          <span
            className="ml-1 min-w-0 truncate text-2xs text-muted-foreground"
            title={typeof description === 'string' ? description : undefined}
            data-testid="scm-pane-description"
          >
            {description}
          </span>
        ) : null}
      </button>
      {hideActionsUntilRevealed ? (
        <div
          data-scm-pane-actions=""
          className={cn('flex shrink-0 items-center gap-0.5', REVEAL_ROOM_CLASS)}
        >
          {persistentActions}
          {actions && !collapsed ? actions : null}
          {moreMenu}
        </div>
      ) : (
        <>
          {persistentActions ? (
            <div className="flex items-center gap-0.5">{persistentActions}</div>
          ) : null}
          {actions && !collapsed ? (
            <div className={cn('flex items-center gap-0.5', reveal)}>{actions}</div>
          ) : null}
          {moreMenu}
        </>
      )}
    </div>
  )
}
