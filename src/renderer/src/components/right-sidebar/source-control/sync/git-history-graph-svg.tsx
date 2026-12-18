import React from 'react'
import type { GitHistoryGraphColorId } from '../../../../../../shared/git/history/git-history-types'
import {
  getGitHistoryItemColor,
  getGitHistoryItemLaneIndex,
  type GitHistoryItemViewModel
} from '../../../../../../shared/git/history/git-history-graph'
import { gitHistoryLaneX, type GitHistoryLaneLayout } from './git-history-graph-lanes'

const SWIMLANE_HEIGHT = 24
const SWIMLANE_WIDTH = 11
const SWIMLANE_CURVE_RADIUS = 5
const CIRCLE_RADIUS = 3.5
const CIRCLE_STROKE_WIDTH = 1.5

export function graphColor(color: GitHistoryGraphColorId): string {
  return `var(--${color})`
}

function GraphPath({
  d,
  color,
  strokeWidth = 1
}: {
  d: string
  color: GitHistoryGraphColorId
  strokeWidth?: number
}): React.JSX.Element {
  return (
    <path
      d={d}
      fill="none"
      stroke={graphColor(color)}
      strokeLinecap="round"
      strokeWidth={strokeWidth}
    />
  )
}

export function GitHistoryGraphOverflowLine({
  x,
  top,
  bottom
}: {
  x: number
  top: number
  bottom: number
}): React.JSX.Element {
  return (
    <line
      x1={x}
      x2={x}
      y1={top}
      y2={bottom}
      stroke="var(--muted-foreground)"
      strokeDasharray="2 2"
      vectorEffect="non-scaling-stroke"
    />
  )
}

export function GitHistoryGraphSvg({
  viewModel,
  visibleWidth,
  rowHeight = SWIMLANE_HEIGHT,
  laneLayout
}: {
  viewModel: GitHistoryItemViewModel
  visibleWidth?: number
  rowHeight?: number
  laneLayout?: GitHistoryLaneLayout
}): React.JSX.Element {
  const { historyItem, inputSwimlanes, outputSwimlanes } = viewModel
  const laneWidth = laneLayout?.laneWidth ?? SWIMLANE_WIDTH
  const maxLanes = laneLayout?.maxLanes ?? Infinity
  const curveRadius = Math.min(SWIMLANE_CURVE_RADIUS, laneWidth / 2)
  const curveInset = laneLayout ? curveRadius : 6
  const laneX = (index: number): number => gitHistoryLaneX(index, laneWidth, maxLanes)
  const overflowX = laneX(maxLanes - 1)
  const inputOverflow = inputSwimlanes.length > maxLanes
  const outputOverflow = outputSwimlanes.length > maxLanes
  const inputIndex = inputSwimlanes.findIndex((node) => node.id === historyItem.id)
  const circleIndex = getGitHistoryItemLaneIndex(viewModel)
  const circleColor = getGitHistoryItemColor(viewModel)
  const cx = laneX(circleIndex)
  const cy = rowHeight / 2
  const intersects = (left: number, right: number, extent = 0.5): boolean =>
    visibleWidth === undefined || (right + extent >= 0 && left - extent <= visibleWidth)

  const paths: { d: string; color: GitHistoryGraphColorId }[] = []
  let outputSwimlaneIndex = 0
  let joinedOverflowLane = false

  for (let index = 0; index < inputSwimlanes.length; index += 1) {
    const { id, color } = inputSwimlanes[index]!
    const x = laneX(index)
    if (id === historyItem.id) {
      if (index === circleIndex) {
        if (historyItem.parentIds.length > 0) {
          outputSwimlaneIndex += 1
        }
      } else if (x !== cx && intersects(Math.min(x - laneWidth, cx), x, laneWidth + 0.5)) {
        const fromOverflow = inputOverflow && x === overflowX
        if (!fromOverflow || !joinedOverflowLane) {
          paths.push({
            color,
            d: `M ${x} 0 A ${laneWidth} ${laneWidth} 0 0 1 ${x - laneWidth} ${cy} H ${cx}`
          })
          joinedOverflowLane = joinedOverflowLane || fromOverflow
        }
      }
      continue
    }

    if (id !== outputSwimlanes[outputSwimlaneIndex]?.id) {
      continue
    }
    const outputX = laneX(outputSwimlaneIndex)
    outputSwimlaneIndex += 1
    if (x === outputX && intersects(x, x)) {
      const top = inputOverflow && x === overflowX ? cy : 0
      const bottom = outputOverflow && x === overflowX ? cy : rowHeight
      if (top !== bottom) {
        paths.push({ color, d: `M ${x} ${top} V ${bottom}` })
      }
    } else if (
      x !== outputX &&
      intersects(Math.min(x, outputX), Math.max(x, outputX), curveRadius + 0.5)
    ) {
      paths.push({
        color,
        d: [
          `M ${x} 0`,
          `V ${cy - curveInset}`,
          `A ${curveRadius} ${curveRadius} 0 0 1 ${x - curveRadius} ${cy}`,
          `H ${outputX + curveRadius}`,
          `A ${curveRadius} ${curveRadius} 0 0 0 ${outputX} ${cy + curveRadius}`,
          `V ${rowHeight}`
        ].join(' ')
      })
    }
  }

  if (historyItem.parentIds.length > 1) {
    const parentOutputIndices = new Map<string, number>()
    for (let index = 0; index < outputSwimlanes.length; index += 1) {
      parentOutputIndices.set(outputSwimlanes[index]!.id, index)
    }
    let branchedIntoOverflowLane = false
    for (let parent = 1; parent < historyItem.parentIds.length; parent += 1) {
      const index = parentOutputIndices.get(historyItem.parentIds[parent]!)
      if (index === undefined) {
        continue
      }
      const x = laneX(index)
      if (!intersects(Math.min(x - laneWidth, cx), Math.max(x, cx), laneWidth + 0.5)) {
        continue
      }
      if (outputOverflow && x === overflowX) {
        if (x !== cx && !branchedIntoOverflowLane) {
          paths.push({ color: circleColor, d: `M ${cx} ${cy} H ${x}` })
          branchedIntoOverflowLane = true
        }
      } else {
        paths.push({
          color: outputSwimlanes[index]!.color,
          d: `M ${x - laneWidth} ${cy} A ${laneWidth} ${laneWidth} 0 0 1 ${x} ${rowHeight} M ${x - laneWidth} ${cy} H ${cx}`
        })
      }
    }
  }

  if (inputIndex !== -1 && !(inputOverflow && cx === overflowX) && intersects(cx, cx)) {
    paths.push({ color: inputSwimlanes[inputIndex]!.color, d: `M ${cx} 0 V ${cy}` })
  }
  if (
    historyItem.parentIds.length > 0 &&
    !(outputOverflow && cx === overflowX) &&
    intersects(cx, cx)
  ) {
    paths.push({ color: circleColor, d: `M ${cx} ${cy} V ${rowHeight}` })
  }

  const width =
    laneLayout?.width ??
    laneWidth * (Math.max(inputSwimlanes.length, outputSwimlanes.length, 1) + 1)
  const isBoundaryNode =
    viewModel.kind === 'incoming-changes' || viewModel.kind === 'outgoing-changes'
  const isMergeNode = historyItem.parentIds.length > 1
  const circleScale = Math.min(laneWidth / SWIMLANE_WIDTH, 1)
  const circleRadius = CIRCLE_RADIUS * circleScale
  const circleStrokeWidth = CIRCLE_STROKE_WIDTH * circleScale
  const outerRadius = (CIRCLE_RADIUS + 3) * circleScale
  const ringRadius = (CIRCLE_RADIUS + 1) * circleScale
  const circleExtent =
    isBoundaryNode || viewModel.kind === 'HEAD'
      ? outerRadius + circleStrokeWidth / 2
      : isMergeNode
        ? ringRadius
        : circleRadius
  const showCircle = intersects(cx, cx, circleExtent)

  return (
    <svg
      aria-hidden="true"
      className="shrink-0 overflow-visible"
      width={width}
      height={rowHeight}
      viewBox={`0 0 ${width} ${rowHeight}`}
    >
      {paths.map((path) => (
        <GraphPath key={path.d} d={path.d} color={path.color} />
      ))}
      {(inputOverflow || outputOverflow) && intersects(overflowX, overflowX) && (
        <GitHistoryGraphOverflowLine
          x={overflowX}
          top={inputOverflow ? 0 : cy}
          bottom={outputOverflow ? rowHeight : cy}
        />
      )}
      {showCircle && viewModel.kind === 'HEAD' && (
        <>
          <circle
            cx={cx}
            cy={cy}
            r={outerRadius}
            fill={graphColor(circleColor)}
            stroke="var(--background)"
            strokeWidth={circleStrokeWidth}
          />
          <circle cx={cx} cy={cy} r={circleStrokeWidth} fill="var(--background)" />
        </>
      )}
      {showCircle && isBoundaryNode && (
        <>
          <circle
            cx={cx}
            cy={cy}
            r={outerRadius}
            fill={graphColor(circleColor)}
            stroke="var(--background)"
            strokeWidth={circleStrokeWidth}
          />
          <circle
            cx={cx}
            cy={cy}
            r={ringRadius}
            fill="var(--background)"
            stroke="var(--background)"
            strokeWidth={(CIRCLE_STROKE_WIDTH + 1) * circleScale}
          />
          <circle
            cx={cx}
            cy={cy}
            r={ringRadius}
            fill="none"
            stroke={graphColor(circleColor)}
            strokeDasharray="4 2"
            strokeWidth={(CIRCLE_STROKE_WIDTH - 1) * circleScale}
          />
        </>
      )}
      {showCircle && !isBoundaryNode && viewModel.kind !== 'HEAD' && isMergeNode && (
        <>
          <circle cx={cx} cy={cy} r={ringRadius} fill={graphColor(circleColor)} />
          <circle cx={cx} cy={cy} r={2 * circleScale} fill="var(--background)" />
        </>
      )}
      {showCircle && !isBoundaryNode && viewModel.kind !== 'HEAD' && !isMergeNode && (
        <circle cx={cx} cy={cy} r={circleRadius} fill={graphColor(circleColor)} />
      )}
    </svg>
  )
}
