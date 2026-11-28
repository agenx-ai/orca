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
const REVEAL_CLASS =
  'opacity-0 group-focus-within/scm-pane:opacity-100 group-hover/scm-pane:opacity-100'

export function ScmPaneHeader({
  title,
  collapsed,
  bodyId,
  first,
  actions,
  persistentActions,
  menu,
  onToggleCollapsed
}: {
  title: React.ReactNode
  collapsed: boolean
  bodyId: string
  first: boolean
  /** Shown while the pane is hovered or holds focus, and only when expanded. */
  actions?: React.ReactNode
  /** Always shown, collapsed or not. */
  persistentActions?: React.ReactNode
  /** DropdownMenuContent children for the "…" button. */
  menu: React.ReactNode
  onToggleCollapsed: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [menuOpen, setMenuOpen] = useState(false)
  const moreLabel = t('sourceControl.panes.moreActions', 'More actions')
  const Chevron = collapsed ? ChevronRight : ChevronDown
  const reveal = menuOpen ? 'opacity-100' : REVEAL_CLASS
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
        <span className="min-w-0 truncate text-2xs font-semibold tracking-wider uppercase text-foreground">
          {title}
        </span>
      </button>
      {persistentActions ? (
        <div className="flex items-center gap-0.5">{persistentActions}</div>
      ) : null}
      {actions && !collapsed ? (
        <div className={cn('flex items-center gap-0.5', reveal)}>{actions}</div>
      ) : null}
      <DropdownMenu onOpenChange={setMenuOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                reveal={menuOpen ? 'pinned' : 'scm-pane'}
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
        <DropdownMenuContent align="end" className="min-w-[180px]">
          {menu}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
