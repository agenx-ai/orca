import type {
  ScmPaneId,
  ScmPaneLayoutState
} from '@/lib/source-control/scm-view/scm-layout-persistence'

export const SCM_PANE_HEADER_PX = 22
export const SCM_PANE_ROW_PX = 22
export const SCM_PANE_MIN_BODY_PX = 44
export const SCM_PANE_KEYBOARD_STEP_PX = 8
export const SCM_PANE_WEIGHTS: Record<ScmPaneId, number> = {
  repositories: 20,
  changes: 40,
  views: 40
}

export const EMPTY_SCM_PANE_LAYOUT: ScmPaneLayoutState = { collapsed: {}, hidden: {}, grow: {} }

export type ScmPaneInput = {
  id: ScmPaneId
  visible: boolean
  collapsed: boolean
  lockedBodyPx: number | null
}

export type ResolvedScmPane =
  | { id: ScmPaneId; mode: 'header' }
  | { id: ScmPaneId; mode: 'locked'; bodyPx: number }
  | { id: ScmPaneId; mode: 'grow'; grow: number }

/** Lock the body to the rows shown, at most `visibleRows`; no rows or 0 visible rows unlock it. */
export function scmLockedBodyPx(rowCount: number, visibleRows: number): number | null {
  return visibleRows === 0 || rowCount === 0
    ? null
    : Math.min(rowCount, visibleRows) * SCM_PANE_ROW_PX
}

/** Factor (0–1) applied to locked bodies and growing panes' minimum bodies so every header
 *  still fits a container shorter than their sum; 1 when everything fits. */
export function scmPaneFitScale(
  panes: readonly ResolvedScmPane[],
  containerPx: number,
  minBodyPx: number
): number {
  const needed = panes.reduce((sum, pane) => {
    if (pane.mode === 'locked') {
      return sum + pane.bodyPx
    }
    return pane.mode === 'grow' ? sum + minBodyPx : sum
  }, 0)
  const available = containerPx - panes.length * SCM_PANE_HEADER_PX
  return needed <= available ? 1 : Math.max(0, available / needed)
}

/** Hidden panes drop out; collapsed panes keep only their header. */
export function resolveScmPaneLayout(
  panes: readonly ScmPaneInput[],
  grow: ScmPaneLayoutState['grow']
): ResolvedScmPane[] {
  return panes
    .filter((pane) => pane.visible)
    .map((pane): ResolvedScmPane => {
      if (pane.collapsed) {
        return { id: pane.id, mode: 'header' }
      }
      if (pane.lockedBodyPx !== null) {
        return { id: pane.id, mode: 'locked', bodyPx: pane.lockedBodyPx }
      }
      return { id: pane.id, mode: 'grow', grow: grow[pane.id] ?? SCM_PANE_WEIGHTS[pane.id] }
    })
}

export type ScmSashPair = { upper: ScmPaneId; lower: ScmPaneId }

/** One entry per boundary between rendered panes. A pair of growing panes, the nearest on each
 *  side, gets one sash: at the boundary right below its upper pane. */
export function scmSashPairs(panes: readonly ResolvedScmPane[]): (ScmSashPair | null)[] {
  return panes.slice(1).map((_, index) => {
    const upper = panes[index]
    const lower = panes.slice(index + 1).find((pane) => pane.mode === 'grow')
    return upper.mode === 'grow' && lower ? { upper: upper.id, lower: lower.id } : null
  })
}

/** Body heights the upper pane may take while the pair keeps its combined height. */
export function scmSashRange(
  upperBodyPx: number,
  lowerBodyPx: number,
  minBodyPx: number
): { min: number; max: number } {
  return { min: minBodyPx, max: Math.max(minBodyPx, upperBodyPx + lowerBodyPx - minBodyPx) }
}

export type ScmGrowPaneSize = { bodyPx: number; grow: number }

/** Grow for a pair after its upper pane takes `upperBodyPx`. The pair keeps its combined height
 *  and combined grow, so every other pane keeps its share. */
export function resizeScmPanePair({
  upper,
  lower,
  upperBodyPx,
  minBodyPx
}: {
  upper: ScmGrowPaneSize
  lower: ScmGrowPaneSize
  upperBodyPx: number
  minBodyPx: number
}): { upper: number; lower: number } {
  const pairBody = upper.bodyPx + lower.bodyPx
  const pairGrow = upper.grow + lower.grow
  if (pairBody <= 0) {
    return { upper: upper.grow, lower: lower.grow }
  }
  const range = scmSashRange(upper.bodyPx, lower.bodyPx, minBodyPx)
  const nextUpper = Math.min(range.max, Math.max(range.min, upperBodyPx))
  const upperGrow = roundGrow((pairGrow * nextUpper) / pairBody)
  return { upper: upperGrow, lower: roundGrow(pairGrow - upperGrow) }
}

function roundGrow(value: number): number {
  return Math.round(value * 1000) / 1000
}
