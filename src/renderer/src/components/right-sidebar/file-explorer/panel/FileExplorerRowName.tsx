import React from 'react'
import { CircleSlash } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { GitFileStatus } from '../../../../../../shared/git/status/git-status-types'
import { STATUS_LABELS } from '../../../../../../shared/git/status/git-status-labels'
import type { TreeNode } from '../tree/file-explorer-types'

type FileExplorerRowNameProps = {
  node: TreeNode
  isSelected: boolean
  /** The compact segment the selection points at, if any. */
  selectedSegmentPath?: string | null
  nodeStatus: GitFileStatus | null
  statusColor: string | null
  isIgnored: boolean
  loadError: string | null
  onSegmentClick: (segment: TreeNode) => void
  onSegmentPress: (segment: TreeNode) => void
  onSegmentContextMenu: (segment: TreeNode) => void
  onSegmentHover?: (segment: TreeNode | null) => void
}

/** Name, load error and Git decoration of a row; a compact row renders each folder as its own target. */
export function FileExplorerRowName({
  node,
  isSelected,
  selectedSegmentPath = null,
  nodeStatus,
  statusColor,
  isIgnored,
  loadError,
  onSegmentClick,
  onSegmentPress,
  onSegmentContextMenu,
  onSegmentHover
}: FileExplorerRowNameProps): React.JSX.Element {
  const t = useTranslate()
  const segments = node.compactSegments
  return (
    <>
      <span
        className={cn(
          'truncate',
          isSelected && !nodeStatus && !isIgnored && 'text-accent-foreground',
          // Reserve space for italic overhang so truncation does not clip the final letter.
          isIgnored && 'italic pr-0.5'
        )}
        style={
          nodeStatus
            ? { color: statusColor ?? undefined }
            : isIgnored
              ? { color: 'var(--git-decoration-ignored)' }
              : undefined
        }
      >
        {segments
          ? segments.map((segment, index) => (
              <React.Fragment key={segment.path}>
                {index > 0 ? <span className="text-muted-foreground">/</span> : null}
                <span
                  data-file-explorer-drop-dir={segment.path}
                  className={cn(
                    'hover:underline',
                    isSelected && segment.path === selectedSegmentPath && 'underline'
                  )}
                  onClick={() => onSegmentClick(segment)}
                  onMouseDown={() => onSegmentPress(segment)}
                  onContextMenu={() => onSegmentContextMenu(segment)}
                  onMouseEnter={() => onSegmentHover?.(segment)}
                  onMouseLeave={() => onSegmentHover?.(null)}
                >
                  {segment.name}
                </span>
              </React.Fragment>
            ))
          : node.name}
      </span>
      {loadError !== null ? (
        <span className="w-0 flex-1 truncate text-destructive" title={loadError}>
          {loadError}
        </span>
      ) : null}
      {nodeStatus ? (
        <span
          className="ml-auto shrink-0 text-[10px] font-semibold tracking-wide mr-2"
          style={{ color: statusColor ?? undefined }}
        >
          {STATUS_LABELS[nodeStatus]}
        </span>
      ) : isIgnored ? (
        <CircleSlash
          aria-label={t(
            'auto.components.right.sidebar.FileExplorerRow.e26010014a',
            'Ignored by .gitignore'
          )}
          className="ml-auto size-3 shrink-0 mr-2"
          style={{ color: 'var(--git-decoration-ignored)' }}
        />
      ) : null}
    </>
  )
}

/** VS Code renderIndentGuides=onHover: guides show while the tree is hovered; the active one always shows. */
export function FileExplorerIndentGuides({
  levels,
  activeLevel
}: {
  levels: number
  activeLevel: number | null
}): React.JSX.Element | null {
  if (levels <= 0) {
    return null
  }
  return (
    <>
      {Array.from({ length: levels }, (_, level) => (
        <span
          key={level}
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-y-0 w-px transition-opacity',
            level === activeLevel
              ? 'bg-muted-foreground/60 opacity-100'
              : 'bg-border opacity-0 group-hover/file-explorer-rows:opacity-100'
          )}
          // Under the ancestor's chevron: row padding (level * 16 + 8) plus half the 12px chevron.
          style={{ left: `${level * 16 + 14}px` }}
        />
      ))}
    </>
  )
}
