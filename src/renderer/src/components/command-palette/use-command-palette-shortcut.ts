import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { getKeybindingContext } from '@/lib/app-commands/app-command-handlers'
import { keybindingMatchesAction } from '../../../../shared/keybindings/matching'
import { shortcutPlatform } from '../../app-shell/chrome/app-window-chrome'

// While open, Go to File switches to the palette itself so it can hand over its own origin.
let quickOpenSwitch: (() => void) | null = null

export function registerQuickOpenCommandPaletteSwitch(switchToPalette: () => void): () => void {
  quickOpenSwitch = switchToPalette
  return () => {
    if (quickOpenSwitch === switchToPalette) {
      quickOpenSwitch = null
    }
  }
}

/**
 * Show All Commands toggles the palette; it replaces Go to File but never another dialog.
 * `browserPageId` is the browser page that had the key, for the palette to return to.
 */
function toggleCommandPalette(browserPageId?: string): boolean {
  const state = useAppStore.getState()
  if (state.activeModal === 'command-palette') {
    state.closeModal()
    return true
  }
  if (state.activeModal === 'quick-open' && quickOpenSwitch) {
    quickOpenSwitch()
    return true
  }
  if (state.activeModal === 'none' || state.activeModal === 'quick-open') {
    state.openModal('command-palette', { browserPageId })
    return true
  }
  return false
}

export function useCommandPaletteShortcut(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        document.querySelector('[data-shortcut-recorder-active]')
      ) {
        return
      }
      const state = useAppStore.getState()
      const matches = keybindingMatchesAction(
        'app.commandPalette',
        event,
        shortcutPlatform,
        state.keybindings,
        {
          context: getKeybindingContext(event.target),
          terminalShortcutPolicy: state.settings?.terminalShortcutPolicy
        }
      )
      if (!matches) {
        return
      }
      if (toggleCommandPalette()) {
        event.preventDefault()
      }
    }
    addAppKeyListener('keydown', onKeyDown)
    // Main takes the chord first in the window and in browser pages, as it does for Go to File.
    const unsubscribe = window.api.ui.onOpenCommandPalette((source) =>
      toggleCommandPalette(source.browserPageId)
    )
    return () => {
      removeAppKeyListener('keydown', onKeyDown)
      unsubscribe()
    }
  }, [])
}
