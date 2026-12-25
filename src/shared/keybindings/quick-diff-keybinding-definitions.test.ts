import { describe, expect, it } from 'vitest'
import type { KeybindingActionId, KeybindingPlatform } from './types'
import { KEYBINDING_DEFINITION_CORE_4 } from './definitions-core-4'
import { KEYBINDING_DEFINITION_CORE_5 } from './definitions-core-5'
import { DEFINITIONS_BY_ID, KEYBINDING_DEFINITIONS } from './definitions'
import { getDefaultBindings } from './effective'
import { keybindingMatchesAction } from './matching'

const PLATFORMS: KeybindingPlatform[] = ['darwin', 'linux', 'win32']

const QUICK_DIFF_ACTIONS: {
  id: KeybindingActionId
  binding: string
  pressed: { key: string; altKey: boolean; shiftKey: boolean }
}[] = [
  {
    id: 'editor.quickDiff.goToPreviousChange',
    binding: 'Alt+Shift+F5',
    pressed: { key: 'F5', altKey: true, shiftKey: true }
  },
  {
    id: 'editor.quickDiff.goToNextChange',
    binding: 'Alt+F5',
    pressed: { key: 'F5', altKey: true, shiftKey: false }
  },
  {
    id: 'editor.quickDiff.showPreviousChange',
    binding: 'Alt+Shift+F3',
    pressed: { key: 'F3', altKey: true, shiftKey: true }
  },
  {
    id: 'editor.quickDiff.showNextChange',
    binding: 'Alt+F3',
    pressed: { key: 'F3', altKey: true, shiftKey: false }
  }
]

describe('quick diff keybinding definitions', () => {
  it('moves the four quick diff actions from core-4 to core-5 once', () => {
    for (const action of QUICK_DIFF_ACTIONS) {
      expect(KEYBINDING_DEFINITION_CORE_4.some((definition) => definition.id === action.id)).toBe(
        false
      )
      const core5Definitions = KEYBINDING_DEFINITION_CORE_5.filter(
        (definition) => definition.id === action.id
      )
      expect(core5Definitions).toHaveLength(1)
      expect(DEFINITIONS_BY_ID.get(action.id)).toBe(core5Definitions[0])
      expect(KEYBINDING_DEFINITIONS.filter((definition) => definition.id === action.id)).toEqual(
        core5Definitions
      )
    }
  })

  it('keeps each quick diff action default chord unchanged on every platform', () => {
    for (const platform of PLATFORMS) {
      for (const action of QUICK_DIFF_ACTIONS) {
        const definition = DEFINITIONS_BY_ID.get(action.id)
        if (!definition) {
          throw new Error(`missing quick diff definition ${action.id}`)
        }
        expect(getDefaultBindings(definition, platform)).toEqual([action.binding])
        expect(keybindingMatchesAction(action.id, action.pressed, platform)).toBe(true)
      }
    }
  })
})
