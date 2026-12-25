import { describe, expect, it } from 'vitest'
import { getDefaultUIState } from '../orca-profiles/constants'
import type { PersistedUIState } from '../orca-profiles/persisted-ui-state-types'
import {
  mergeWindowChromeUIState,
  overlayWindowChromeUIState,
  parseWindowChromeUIState,
  partitionSecondaryUIUpdates,
  pickWindowChromeLayoutUIState,
  snapshotWindowChromeUIState
} from './window-chrome-ui-state'

describe('per-window right sidebar tab map', () => {
  it('seeds each window with its own copy of the worktree tab map', () => {
    const shared: PersistedUIState = {
      ...getDefaultUIState(),
      rightSidebarTabByWorktree: { 'wt-main': 'source-control' }
    }
    const winA = snapshotWindowChromeUIState(shared)
    const winB = snapshotWindowChromeUIState(shared)

    expect(winA.rightSidebarTabByWorktree).toEqual({ 'wt-main': 'source-control' })
    expect(winB.rightSidebarTabByWorktree).toEqual({ 'wt-main': 'source-control' })
    expect(winA.rightSidebarTabByWorktree).not.toBe(shared.rightSidebarTabByWorktree)
    expect(winA.rightSidebarTabByWorktree).not.toBe(winB.rightSidebarTabByWorktree)

    const { perWindow } = partitionSecondaryUIUpdates({
      rightSidebarTabByWorktree: { 'wt-a': 'ports' }
    })
    const updatedA = mergeWindowChromeUIState(winA, perWindow)
    expect(perWindow).toEqual({ rightSidebarTabByWorktree: { 'wt-a': 'ports' } })
    expect(updatedA.rightSidebarTabByWorktree).toEqual({ 'wt-a': 'ports' })
    expect(winA.rightSidebarTabByWorktree).toEqual({ 'wt-main': 'source-control' })
    expect(winB.rightSidebarTabByWorktree).toEqual({ 'wt-main': 'source-control' })
    expect(shared.rightSidebarTabByWorktree).toEqual({ 'wt-main': 'source-control' })

    expect(overlayWindowChromeUIState(shared, updatedA).rightSidebarTabByWorktree).toEqual({
      'wt-a': 'ports'
    })
    expect(overlayWindowChromeUIState(shared, winB).rightSidebarTabByWorktree).toEqual({
      'wt-main': 'source-control'
    })

    const picked = pickWindowChromeLayoutUIState(shared)
    expect(picked.rightSidebarTabByWorktree).toEqual({ 'wt-main': 'source-control' })
    expect(picked.rightSidebarTabByWorktree).not.toBe(shared.rightSidebarTabByWorktree)
  })

  it('parses per-worktree sidebar tabs, keeping an empty map but dropping illegal input', () => {
    expect(
      parseWindowChromeUIState({
        rightSidebarTabByWorktree: {
          'wt-a': 'source-control',
          'wt-search': 'search',
          'wt-bot': 'bot-activity',
          'wt-bad': 'bogus'
        }
      })
    ).toEqual({
      rightSidebarTabByWorktree: { 'wt-a': 'source-control', 'wt-search': 'explorer' }
    })
    expect(parseWindowChromeUIState({ rightSidebarTabByWorktree: {} })).toEqual({
      rightSidebarTabByWorktree: {}
    })
    expect(parseWindowChromeUIState({ rightSidebarTabByWorktree: [] })).toBeUndefined()
    expect(parseWindowChromeUIState({ rightSidebarTab: 'ports' })).toEqual({
      rightSidebarTab: 'ports'
    })
  })
})
