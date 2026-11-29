import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Star } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { SCM_VIEWS, type ScmViewId } from './scm-view-registry'

// size-5 icons with the strip's 1px gap.
const ICON_PITCH_PX = 21

/**
 * How many icons fit in the header (`[data-scm-pane-header]`) beside its widest view title and the
 * `reservePx` the rest of the header takes. Only the header's width and the title font decide it,
 * never the current view, so switching views does not move the strip. Unmeasurable headers show
 * every icon.
 */
function useFittingIconCount(
  toolbarRef: React.RefObject<HTMLDivElement | null>,
  titles: readonly string[],
  reservePx: number,
  onFit: (count: number) => void
): void {
  const titleKey = titles.join('\0')
  useLayoutEffect(() => {
    const header = toolbarRef.current?.closest<HTMLElement>('[data-scm-pane-header]')
    const title = header?.querySelector<HTMLElement>('[data-scm-pane-title]')
    const context = document.createElement('canvas').getContext('2d')
    if (!header || !title || !context || typeof ResizeObserver === 'undefined') {
      return
    }
    const measure = (): void => {
      const width = header.getBoundingClientRect().width
      if (width === 0) {
        return
      }
      const style = getComputedStyle(title)
      context.font = style.font
      context.letterSpacing = style.letterSpacing
      // The title is uppercased by CSS.
      const widest = Math.max(
        ...titleKey.split('\0').map((text) => context.measureText(text.toUpperCase()).width)
      )
      const room = width - reservePx - Math.ceil(widest) - 1
      onFit(Math.max(0, Math.min(SCM_VIEWS.length, Math.floor((room + 1) / ICON_PITCH_PX))))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(header)
    // A loaded font or another UI font resizes the title without resizing the header.
    observer.observe(title)
    return () => observer.disconnect()
  }, [onFit, reservePx, titleKey, toolbarRef])
}

/**
 * One icon per view. Other views are plain buttons that switch to them; the current one opens its
 * menu (Set as Default).
 * `unsupported` maps views the host cannot show to the tooltip explaining why; they are disabled.
 * Only the first `shown` icons render; `onFit` reports how many fit (see useFittingIconCount) and
 * the rest are left to the pane's "…" menu.
 */
export function ScmViewsIconStrip({
  current,
  defaultViewId,
  unsupported,
  shown = SCM_VIEWS.length,
  reservePx = 0,
  onFit,
  onSelect,
  onSetAsDefault
}: {
  current: ScmViewId
  defaultViewId: ScmViewId
  unsupported: ReadonlyMap<ScmViewId, string>
  shown?: number
  reservePx?: number
  onFit?: (count: number) => void
  onSelect: (id: ScmViewId) => void
  onSetAsDefault: (id: ScmViewId) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [menuOpen, setMenuOpen] = useState(false)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const titles = SCM_VIEWS.map((view) => view.title(t))
  useFittingIconCount(toolbarRef, titles, reservePx, onFit ?? noop)
  // The selected icon remounts inside its menu, so focus is moved to it after a switch.
  const focusNext = useRef<ScmViewId | null>(null)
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
      data-current-view={current}
    >
      {SCM_VIEWS.slice(0, shown).map((view) => {
        const title = view.title(t)
        const Icon = view.icon
        const selected = view.id === current
        const blocked = unsupported.get(view.id)
        const button = (
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            pressed={selected}
            aria-label={title}
            aria-pressed={selected}
            data-scm-view-icon={view.id}
            disabled={blocked !== undefined && !selected}
            className="size-5"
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
              <DropdownMenuContent align="end" className="min-w-[180px]">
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

function noop(): void {}
