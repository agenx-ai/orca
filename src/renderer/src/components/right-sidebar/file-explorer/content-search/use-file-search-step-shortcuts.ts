import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { getKeybindingContext } from '@/lib/app-commands/app-command-handlers'
import { keybindingMatchesAction } from '../../../../../../shared/keybindings/matching'
import { navigateActiveFileSearchMatch } from './file-search-match-navigation'

const MONACO_EDITOR_SELECTOR = '.monaco-editor'
// Only the references peek takes F4; the diagnostics peek shares `.peekview-widget` but not this class.
const MONACO_PEEK_VIEW_SELECTOR = '.reference-zone-widget'

function isElementVisibleInDom(element: Element, stopAt?: Element | null): boolean {
  let current: Element | null = element
  while (current) {
    if (current instanceof HTMLElement && current.hidden) {
      return false
    }
    const style = window.getComputedStyle(current)
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false
    }
    if (current === stopAt) {
      break
    }
    current = current.parentElement
  }
  return true
}

/** True when focus is inside a Monaco editor that hosts or sits within a visible references peek. */
export function hasVisibleMonacoPeekView(target: EventTarget | null): boolean {
  const element =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null
  if (!element) {
    return false
  }
  const editor = element.closest(MONACO_EDITOR_SELECTOR)
  if (!editor) {
    return false
  }
  const enclosingPeek = element.closest(MONACO_PEEK_VIEW_SELECTOR)
  if (enclosingPeek && isElementVisibleInDom(enclosingPeek)) {
    return true
  }
  for (const peek of editor.querySelectorAll(MONACO_PEEK_VIEW_SELECTOR)) {
    if (isElementVisibleInDom(peek, editor)) {
      return true
    }
  }
  return false
}

/** F4 / Shift+F4 anywhere in the app while the active workspace has search results, like VS Code. */
export function useFileSearchStepShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Yield to Monaco reference peek (`goToNextReference` / `goToPreviousReference`), and keep F4 free for terminals.
      if (
        event.defaultPrevented ||
        event.isComposing ||
        getKeybindingContext(event.target) !== 'app' ||
        hasVisibleMonacoPeekView(event.target) ||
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
