import type { GitHistoryGraphNode } from '../../../../../../shared/git/history/git-history-graph'
import type { GitHistoryGraphColorId } from '../../../../../../shared/git/history/git-history-types'

export type GitHistoryLaneLayout = { laneWidth: number; maxLanes: number; width: number }

export function gitHistoryLaneX(index: number, laneWidth: number, maxLanes = Infinity): number {
  return laneWidth * Math.min(index + 1, maxLanes)
}

/** A null color denotes the rightmost aggregated lane. */
export function projectGitHistoryContinuation(
  swimlanes: readonly GitHistoryGraphNode[],
  { laneWidth, maxLanes }: GitHistoryLaneLayout
): { x: number; color: GitHistoryGraphColorId | null }[] {
  return swimlanes.slice(0, maxLanes).map(({ color }, index) => ({
    x: gitHistoryLaneX(index, laneWidth, maxLanes),
    color: index === maxLanes - 1 && swimlanes.length > maxLanes ? null : color
  }))
}
