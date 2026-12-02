import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { getKeybindingContext } from '@/lib/app-commands/app-command-handlers'
import { keybindingMatchesAction } from '../../../../../../shared/keybindings/matching'
import { navigateActiveFileSearchMatch } from './file-search-match-navigation'

/** F4 / Shift+F4 anywhere in the app while the active workspace has search results, like VS Code. */
export function useFileSearchStepShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // F4 types nothing, so editors and inputs don't claim it; terminals keep it for their apps.
      if (
        event.defaultPrevented ||
        event.isComposing ||
        getKeybindingContext(event.target) !== 'app' ||
        document.querySelector('[data-shortcut-recorder-active]')
      ) {
        return
      }
      const { keybindings } = useAppStore.getState()
      const platform = getShortcutPlatform()
      const direction = keybindingMatchesAction('search.nextResult', event, platform, keybindings)
        ? 1
        : keybindingMatchesAction('search.previousResult', event, platform, keybindings)
          ? -1
          : null
      if (direction !== null && navigateActiveFileSearchMatch(direction)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [])
}
