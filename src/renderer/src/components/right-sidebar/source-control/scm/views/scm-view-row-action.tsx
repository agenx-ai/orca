import type React from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** An icon button at a views-pane row's end; with `blockedReason` it is off and its tooltip says why. */
export function ScmViewRowAction({
  label,
  blockedReason,
  disabled,
  onClick,
  children,
  ...buttonProps
}: Omit<React.ComponentProps<'button'>, 'onClick' | 'children'> & {
  label: string
  blockedReason?: string | null
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const blocked = blockedReason ?? null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* Disabled buttons fire no pointer events; the span keeps the tooltip. */}
        <span className="inline-flex">
          <Button
            {...buttonProps}
            type="button"
            variant="ghost"
            size="icon-xs"
            className="size-5 opacity-0 group-hover/scm-row:opacity-100 focus-visible:opacity-100"
            aria-label={blocked ? `${label}. ${blocked}` : label}
            disabled={blocked !== null || disabled}
            onClick={(event) => {
              event.stopPropagation()
              onClick()
            }}
          >
            {children}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {blocked ?? label}
      </TooltipContent>
    </Tooltip>
  )
}
