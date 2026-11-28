import type React from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useScmViewRowSelection } from './scm-view-row-selection'

/** Indent per tree level, matching VS Code's 8px tree indent plus the twistie. */
export const SCM_VIEW_INDENT_PX = 12

export type ScmViewTreeRowProps = Omit<React.ComponentProps<'div'>, 'onClick'> & {
  nodeId: string
  depth: number
  /** Undefined for leaves; they keep the twistie's space so labels align. */
  expanded?: boolean
  icon?: React.ReactNode
  label: React.ReactNode
  /** Muted text after the label. */
  description?: React.ReactNode
  /** Controls shown at the row's end, outside the row button. */
  actions?: React.ReactNode
  /** Badges between the icon and the label (refs). */
  leading?: React.ReactNode
  tooltip?: string
  onActivate?: (event: React.MouseEvent<HTMLButtonElement>) => void
}

/** One 22px row of a views-pane tree. */
export function ScmViewTreeRow({
  nodeId,
  depth,
  expanded,
  icon,
  label,
  description,
  actions,
  leading,
  tooltip,
  onActivate,
  className,
  ...rootProps
}: ScmViewTreeRowProps): React.JSX.Element {
  const { selected, select } = useScmViewRowSelection(nodeId)
  const Chevron = expanded ? ChevronDown : ChevronRight
  return (
    <div
      {...rootProps}
      data-current={selected || undefined}
      className={cn(
        'group/scm-row flex h-5.5 min-w-0 items-center pr-1 hover:bg-accent',
        selected && 'bg-accent',
        className
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        title={tooltip}
        className="flex h-full min-w-0 flex-1 items-center gap-1 text-left text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
        style={{ paddingLeft: 4 + depth * SCM_VIEW_INDENT_PX }}
        onClick={(event) => {
          select()
          onActivate?.(event)
        }}
      >
        {expanded === undefined ? (
          <span className="size-4 shrink-0" />
        ) : (
          <Chevron className="size-4 shrink-0 text-muted-foreground" />
        )}
        {icon ? (
          <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>
        ) : null}
        {leading}
        <span className="min-w-0 shrink truncate text-foreground">{label}</span>
        {description ? (
          <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
            {description}
          </span>
        ) : null}
      </button>
      {actions ? <div className="flex shrink-0 items-center gap-0.5">{actions}</div> : null}
    </div>
  )
}
