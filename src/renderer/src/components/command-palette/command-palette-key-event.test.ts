import { describe, expect, it } from 'vitest'
import { KEYBINDING_DEFINITIONS } from '../../../../shared/keybindings/definitions'
import { getEffectiveKeybindingsForDefinition } from '../../../../shared/keybindings/effective'
import { keybindingMatchesAction } from '../../../../shared/keybindings/matching'
import { isDoubleTapBinding } from '../../../../shared/keybindings/normalization'
import { syntheticKeyInitForBinding } from './command-palette-key-event'

const PLATFORMS: NodeJS.Platform[] = ['darwin', 'linux', 'win32']

describe('syntheticKeyInitForBinding', () => {
  it.each(PLATFORMS)('builds a keydown each default chord matches on %s', (platform) => {
    const misses: string[] = []
    for (const definition of KEYBINDING_DEFINITIONS) {
      for (const binding of getEffectiveKeybindingsForDefinition(definition, platform)) {
        if (isDoubleTapBinding(binding)) {
          continue
        }
        const init = syntheticKeyInitForBinding(binding, platform)
        if (!init || !keybindingMatchesAction(definition.id, init, platform)) {
          misses.push(`${definition.id} ${binding}`)
        }
      }
    }
    expect(misses).toEqual([])
  })

  it('returns null for double taps', () => {
    expect(syntheticKeyInitForBinding('DoubleTap+Shift', 'linux')).toBeNull()
  })
})
