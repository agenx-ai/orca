import { describe, expect, it } from 'vitest'
import {
  resizeScmPanePair,
  resolveScmPaneLayout,
  scmLockedBodyPx,
  scmPaneFitScale,
  scmSashPairs
} from './scm-pane-layout'

describe('resolveScmPaneLayout', () => {
  it('keeps only the header of a collapsed pane, drops hidden panes, and fixes locked ones', () => {
    expect(
      resolveScmPaneLayout(
        [
          { id: 'repositories', visible: true, collapsed: false, lockedBodyPx: 66 },
          { id: 'changes', visible: false, collapsed: false, lockedBodyPx: null },
          { id: 'views', visible: true, collapsed: true, lockedBodyPx: null }
        ],
        { views: 55 }
      )
    ).toEqual([
      { id: 'repositories', mode: 'locked', bodyPx: 66 },
      { id: 'views', mode: 'header' }
    ])
  })

  it('uses dragged grow over the default weight', () => {
    expect(
      resolveScmPaneLayout(
        [
          { id: 'changes', visible: true, collapsed: false, lockedBodyPx: null },
          { id: 'views', visible: true, collapsed: false, lockedBodyPx: null }
        ],
        { changes: 64, views: 16 }
      )
    ).toEqual([
      { id: 'changes', mode: 'grow', grow: 64 },
      { id: 'views', mode: 'grow', grow: 16 }
    ])
  })
})

describe('scmLockedBodyPx', () => {
  it('locks to the row count up to the visible rows, and unlocks at 0 rows or 0 visible', () => {
    expect(scmLockedBodyPx(3, 10)).toBe(66)
    expect(scmLockedBodyPx(25, 10)).toBe(220)
    expect(scmLockedBodyPx(5, 0)).toBeNull()
    expect(scmLockedBodyPx(0, 10)).toBeNull()
  })
})

describe('scmPaneFitScale', () => {
  const panes = [
    { id: 'repositories' as const, mode: 'locked' as const, bodyPx: 66 },
    { id: 'changes' as const, mode: 'grow' as const, grow: 40 },
    { id: 'views' as const, mode: 'grow' as const, grow: 40 }
  ]

  it('leaves room for every header when the container is too short for the bodies', () => {
    expect(scmPaneFitScale(panes, 500, 44)).toBe(1)
    // 154px left after three 22px headers; 66 locked + 2 × 44 minimum = 154.
    expect(scmPaneFitScale(panes, 220, 44)).toBe(1)
    expect(scmPaneFitScale(panes, 143, 44)).toBe(0.5)
    expect(scmPaneFitScale(panes, 60, 44)).toBe(0)
  })
})

describe('scmSashPairs', () => {
  it('skips locked panes', () => {
    expect(
      scmSashPairs([
        { id: 'repositories', mode: 'locked', bodyPx: 66 },
        { id: 'changes', mode: 'grow', grow: 40 },
        { id: 'views', mode: 'grow', grow: 40 }
      ])
    ).toEqual([null, { upper: 'changes', lower: 'views' }])
  })

  it('gives a pair split by a collapsed pane one sash, right below the upper pane', () => {
    expect(
      scmSashPairs([
        { id: 'repositories', mode: 'grow', grow: 20 },
        { id: 'changes', mode: 'header' },
        { id: 'views', mode: 'grow', grow: 40 }
      ])
    ).toEqual([{ upper: 'repositories', lower: 'views' }, null])
  })
})

describe('resizeScmPanePair', () => {
  it('moves height between the pair, keeping their combined grow', () => {
    expect(
      resizeScmPanePair({
        upper: { bodyPx: 200, grow: 40 },
        lower: { bodyPx: 200, grow: 40 },
        upperBodyPx: 250,
        minBodyPx: 44
      })
    ).toEqual({ upper: 50, lower: 30 })
  })

  it('clamps to the minimum body height on either side', () => {
    expect(
      resizeScmPanePair({
        upper: { bodyPx: 200, grow: 40 },
        lower: { bodyPx: 200, grow: 40 },
        upperBodyPx: 10,
        minBodyPx: 44
      })
    ).toEqual({ upper: 8.8, lower: 71.2 })
    expect(
      resizeScmPanePair({
        upper: { bodyPx: 200, grow: 40 },
        lower: { bodyPx: 200, grow: 40 },
        upperBodyPx: 1000,
        minBodyPx: 44
      })
    ).toEqual({ upper: 71.2, lower: 8.8 })
  })
})
