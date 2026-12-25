import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import { toggleQuickOpenFromShortcut } from '@/hooks/app-commands/quick-open-command'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { getKeybindingContext } from '@/lib/app-commands/app-command-handlers'
import { keybindingMatchesAction } from '../../../../../shared/keybindings/matching'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'

/**
 * Renderer fallback for `worktree.quickOpen` (`Ctrl+P`/`Cmd+P`).
 * Mirrors `useCommandPaletteShortcut` so shortcuts dispatched directly to the renderer
 * (CDP `Input.dispatchKeyEvent`, web client, synthetic keydowns) behave the same as
 * main-process `before-input-event` routing.
 */
export function useQuickOpenShortcut(): void {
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
        'worktree.quickOpen',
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
      if (toggleQuickOpenFromShortcut(state)) {
        event.preventDefault()
      }
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => {
      removeAppKeyListener('keydown', onKeyDown)
    }
  }, [])
}
