import React, { useEffect, useRef, useState } from 'react'
import { ListFilter, Star } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { SCM_VIEWS, type ScmViewId } from './scm-view-registry'

const ICON_BUTTON_CLASS = 'size-5 text-muted-foreground hover:text-foreground'

/**
 * One icon per view. Other views are plain buttons that switch to them; the current one opens its
 * menu (Filter Repositories when there is more than one repository, Set as Default).
 * `unsupported` maps views the host cannot show to the tooltip explaining why; they are disabled.
 */
export function ScmViewsIconStrip({
  current,
  defaultViewId,
  canFilter,
  unsupported,
  onSelect,
  onFilterRepositories,
  onSetAsDefault
}: {
  current: ScmViewId
  defaultViewId: ScmViewId
  canFilter: boolean
  unsupported: ReadonlyMap<ScmViewId, string>
  onSelect: (id: ScmViewId) => void
  onFilterRepositories: () => void
  onSetAsDefault: (id: ScmViewId) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [menuOpen, setMenuOpen] = useState(false)
  const toolbarRef = useRef<HTMLDivElement>(null)
  // The selected icon remounts inside its menu, so focus is moved to it after a switch.
  const focusNext = useRef<ScmViewId | null>(null)
  // The filter popover anchors here; focus returning to the icon would dismiss it at once.
  const openingFilter = useRef(false)
  useEffect(() => {
    if (focusNext.current !== current) {
      return
    }
    focusNext.current = null
    toolbarRef.current
      ?.querySelector<HTMLButtonElement>(`[data-scm-view-icon="${current}"]`)
      ?.focus()
  }, [current])

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      className="flex items-center gap-px"
      data-testid="scm-views-icon-strip"
    >
      {SCM_VIEWS.map((view) => {
        const title = view.title(t)
        const Icon = view.icon
        const selected = view.id === current
        const blocked = unsupported.get(view.id)
        const button = (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={title}
            aria-pressed={selected}
            data-scm-view-icon={view.id}
            disabled={blocked !== undefined && !selected}
            className={cn(ICON_BUTTON_CLASS, selected && 'bg-accent text-foreground')}
            onClick={
              selected
                ? undefined
                : () => {
                    focusNext.current = view.id
                    onSelect(view.id)
                  }
            }
          >
            <Icon className="size-3.5" />
          </Button>
        )
        const tooltip = (
          <TooltipContent side="top" sideOffset={4}>
            {blocked ?? title}
          </TooltipContent>
        )
        if (!selected) {
          return (
            <Tooltip key={view.id}>
              <TooltipTrigger asChild>
                {/* A disabled button fires no pointer events, so the wrapper shows its tooltip. */}
                {blocked !== undefined ? <span className="inline-flex">{button}</span> : button}
              </TooltipTrigger>
              {tooltip}
            </Tooltip>
          )
        }
        return (
          <Tooltip key={view.id}>
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
              </TooltipTrigger>
              <DropdownMenuContent
                align="end"
                className="min-w-[180px]"
                onCloseAutoFocus={(event) => {
                  if (openingFilter.current) {
                    openingFilter.current = false
                    event.preventDefault()
                  }
                }}
              >
                {canFilter ? (
                  <DropdownMenuItem
                    onSelect={() => {
                      openingFilter.current = true
                      onFilterRepositories()
                    }}
                  >
                    <ListFilter className="size-3.5" />
                    {t('sourceControl.views.filterRepositoriesMenu', 'Filter Repositories...')}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  disabled={view.id === defaultViewId}
                  onSelect={() => onSetAsDefault(view.id)}
                >
                  <Star className="size-3.5" />
                  {t('sourceControl.views.setAsDefault', 'Set as Default')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {tooltip}
          </Tooltip>
        )
      })}
    </div>
  )
}
