import { describe, expect, it } from 'vitest'
import { getEffectiveKeybindingsForAction } from './effective'
import { findKeybindingConflicts } from './formatting'
import { keybindingMatchesAction } from './matching'
import { resolveWindowShortcutAction } from './window-shortcut-policy'

const PLATFORMS: readonly NodeJS.Platform[] = ['darwin', 'linux', 'win32']

function modShiftPInput(platform: NodeJS.Platform) {
  return platform === 'darwin'
    ? { type: 'keyDown', key: 'P', code: 'KeyP', meta: true, shift: true }
    : { type: 'keyDown', key: 'P', code: 'KeyP', control: true, shift: true }
}

describe('app.commandPalette keybinding invariants', () => {
  it('resolves Mod+Shift+P on every platform by default without conflicts', () => {
    for (const platform of PLATFORMS) {
      expect(resolveWindowShortcutAction(modShiftPInput(platform), platform)).toEqual({
        type: 'openCommandPalette'
      })
      expect(
        findKeybindingConflicts(
          platform,
          {},
          {
            relevantActionIds: ['app.commandPalette'],
            includeMainProcessInterception: true
          }
        )
      ).toEqual([])
    }
  })

  it('yields its default binding when a user customizes another action to Mod+Shift+P', () => {
    const overrides = { 'editor.save': ['Mod+Shift+P'] }
    for (const platform of PLATFORMS) {
      expect(getEffectiveKeybindingsForAction('app.commandPalette', platform, overrides)).toEqual(
        []
      )
      expect(resolveWindowShortcutAction(modShiftPInput(platform), platform, overrides)).toBeNull()
      expect(
        keybindingMatchesAction('app.commandPalette', modShiftPInput(platform), platform, overrides)
      ).toBe(false)
      expect(
        findKeybindingConflicts(platform, overrides, { includeMainProcessInterception: true })
      ).toEqual([])
    }
  })

  it('yields to platform-specific custom bindings that match Mod+Shift+P', () => {
    expect(
      resolveWindowShortcutAction(modShiftPInput('darwin'), 'darwin', {
        'editor.save': ['Cmd+Shift+P']
      })
    ).toBeNull()
    expect(
      resolveWindowShortcutAction(modShiftPInput('linux'), 'linux', {
        'tab.newTerminal': ['Ctrl+Shift+P']
      })
    ).toBeNull()
  })

  it('keeps an explicit app.commandPalette override and flags conflicts normally', () => {
    const overrides = {
      'app.commandPalette': ['Mod+Shift+P'],
      'editor.save': ['Mod+Shift+P']
    }
    for (const platform of PLATFORMS) {
      expect(resolveWindowShortcutAction(modShiftPInput(platform), platform, overrides)).toEqual({
        type: 'openCommandPalette'
      })
      expect(
        findKeybindingConflicts(platform, overrides, { includeMainProcessInterception: true }).some(
          (conflict) =>
            conflict.actionIds.includes('app.commandPalette') &&
            conflict.actionIds.includes('editor.save')
        )
      ).toBe(true)
    }
  })
})
