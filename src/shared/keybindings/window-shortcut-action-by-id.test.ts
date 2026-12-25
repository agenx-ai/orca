import { describe, expect, it } from 'vitest'
import { KEYBINDING_DEFINITIONS } from './definitions'
import { windowShortcutActionForId } from './window-shortcut-action-by-id'
import { getWindowShortcutActionId } from './window-shortcut-policy'

describe('windowShortcutActionForId', () => {
  it('inverts getWindowShortcutActionId for every action it maps', () => {
    const mismatches: string[] = []
    for (const { id } of KEYBINDING_DEFINITIONS) {
      const action = windowShortcutActionForId(id)
      if (action && getWindowShortcutActionId(action) !== id) {
        mismatches.push(id)
      }
    }
    expect(mismatches).toEqual([])
  })
})
