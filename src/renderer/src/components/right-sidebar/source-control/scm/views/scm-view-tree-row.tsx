import { useState, type JSX, type ComponentProps, type MouseEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useScmViewRowSelection } from './scm-view-row-selection'

/** Indent per tree level, matching VS Code's 8px tree indent plus the twistie. */
export const SCM_VIEW_INDENT_PX = 12
export const SCM_VIEW_ROW_HEIGHT_PX = 22

export type ScmViewTreeRowProps = Omit<ComponentProps<'div'>, 'onClick'> & {
  nodeId: string
  depth: number
  /** Optional graph column before the twistie. */
  graph?: ReactNode
  /** Undefined for leaves; they keep the twistie's space so labels align. */
  expanded?: boolean
  icon?: ReactNode
  label: ReactNode
  /** Muted text after the label. */
  description?: ReactNode
  /** Controls shown at the row's end, outside the row button. */
  actions?: ReactNode
  /** Badges between the icon and the label (refs). */
  leading?: ReactNode
  tooltip?: string
  /** `aria-keyshortcuts` of the row's main button. */
  keyShortcuts?: string
  onActivate?: (event: MouseEvent<HTMLButtonElement>) => void
}

/** One 22px row of a views-pane tree. */
export function ScmViewTreeRow({
  nodeId,
  depth,
  graph,
  expanded,
  icon,
  label,
  description,
  actions,
  leading,
  tooltip,
  keyShortcuts,
  onActivate,
  className,
  onPointerEnter,
  onPointerLeave,
  onFocus,
  onBlur,
  ...rootProps
}: ScmViewTreeRowProps): JSX.Element {
  const { selected, select } = useScmViewRowSelection(nodeId)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const showActions = actions && (selected || hovered || focused)
  const Chevron = expanded ? ChevronDown : ChevronRight
  return (
    <div
      {...rootProps}
      data-current={selected || undefined}
      onPointerEnter={(event) => {
        onPointerEnter?.(event)
        if (actions) {
          setHovered(true)
        }
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event)
        if (actions) {
          setHovered(false)
        }
      }}
      onFocus={(event) => {
        onFocus?.(event)
        if (actions) {
          setFocused(true)
        }
      }}
      onBlur={(event) => {
        onBlur?.(event)
        if (actions && !event.currentTarget.contains(event.relatedTarget)) {
          setFocused(false)
        }
      }}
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
        aria-keyshortcuts={keyShortcuts}
        className="flex h-full min-w-0 flex-1 items-center gap-1 text-left text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
        style={{ paddingLeft: 4 + depth * SCM_VIEW_INDENT_PX }}
        onClick={(event) => {
          select()
          onActivate?.(event)
        }}
      >
        {graph}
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
      {showActions ? <div className="flex shrink-0 items-center gap-0.5">{actions}</div> : null}
    </div>
  )
}
