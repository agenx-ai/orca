import type React from 'react'
import {
  getGitHistoryItemColor,
  type GitHistoryGraphNode,
  type GitHistoryItemViewModel
} from '../../../../../../../../shared/git/history/git-history-graph'
import { projectGitHistoryContinuation } from '../../../sync/git-history-graph-lanes'
import {
  GitHistoryGraphOverflowLine,
  GitHistoryGraphSvg,
  graphColor
} from '../../../sync/git-history-graph-svg'
import { SCM_VIEW_INDENT_PX, SCM_VIEW_ROW_HEIGHT_PX } from '../scm-view-tree-row'

const LAYOUT = { width: 36, laneWidth: 8, maxLanes: 4 }

export function scmCommitGraphStart(first: GitHistoryItemViewModel): GitHistoryGraphNode[] {
  // The Compare row leads into HEAD; otherwise the graph would start at HEAD's dot.
  return first.inputSwimlanes.length > 0
    ? first.inputSwimlanes
    : [{ id: first.historyItem.id, color: getGitHistoryItemColor(first) }]
}

export function ScmCommitGraphRow({ row }: { row: GitHistoryItemViewModel }): React.JSX.Element {
  return (
    <span className="flex shrink-0" data-testid="scm-commit-graph">
      <GitHistoryGraphSvg viewModel={row} rowHeight={SCM_VIEW_ROW_HEIGHT_PX} laneLayout={LAYOUT} />
    </span>
  )
}

export function ScmCommitGraphContinuation({
  lanes
}: {
  lanes: readonly GitHistoryGraphNode[]
}): React.JSX.Element {
  return (
    <svg
      aria-hidden="true"
      className="block h-full shrink-0"
      data-testid="scm-commit-graph-continuation"
      width={LAYOUT.width}
      viewBox={`0 0 ${LAYOUT.width} ${SCM_VIEW_ROW_HEIGHT_PX}`}
      preserveAspectRatio="none"
    >
      {projectGitHistoryContinuation(lanes, LAYOUT).map(({ x, color }) =>
        color === null ? (
          <GitHistoryGraphOverflowLine key={x} x={x} top={0} bottom={SCM_VIEW_ROW_HEIGHT_PX} />
        ) : (
          <line
            x1={x}
            x2={x}
            y1={0}
            y2={SCM_VIEW_ROW_HEIGHT_PX}
            stroke={graphColor(color)}
            key={x}
          />
        )
      )}
    </svg>
  )
}

export function ScmCommitGraphBlock({
  lanes,
  depth,
  children
}: {
  lanes?: readonly GitHistoryGraphNode[]
  depth: number
  children: React.ReactNode
}): React.JSX.Element {
  if (!lanes) {
    return <>{children}</>
  }
  return (
    <div className="relative" style={{ paddingLeft: LAYOUT.width + 4 }}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0"
        style={{ left: 4 + depth * SCM_VIEW_INDENT_PX }}
      >
        <ScmCommitGraphContinuation lanes={lanes} />
      </div>
      {children}
    </div>
  )
}
