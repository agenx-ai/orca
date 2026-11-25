import React from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useScmWriteGate } from '../scm/repos/scm-write-gate'

export function ActionButton({
  icon: Icon,
  title,
  onClick,
  disabled: disabledProp,
  writes = true
}: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  onClick: (event: React.MouseEvent) => void
  disabled?: boolean
  /** Read-only actions (open, view) stay live while the repo's host is unreachable. */
  writes?: boolean
}): React.JSX.Element {
  const gate = useScmWriteGate()
  const blockedReason = writes && !gate.writable ? gate.reason : null
  const disabled = disabledProp || blockedReason !== null
  // Share App's TooltipProvider for adjacent-trigger handoff; keep buttons interactive because Chromium disables tooltip pointers.
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className={cn(
            'text-muted-foreground hover:bg-background/70 hover:text-foreground',
            disabled && 'opacity-50 cursor-not-allowed'
          )}
          aria-label={title}
          aria-disabled={disabled}
          onClick={(event) => {
            if (disabled) {
              event.preventDefault()
              event.stopPropagation()
              return
            }
            onClick(event)
          }}
        >
          <Icon className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {blockedReason ?? title}
      </TooltipContent>
    </Tooltip>
  )
}
