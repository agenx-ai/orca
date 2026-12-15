import type { KeybindingActionId } from '../../../../../../shared/keybindings/types'
import type { TerminalShortcutAction } from './terminal-shortcut-policy'

type TerminalCommandAction = Exclude<
  TerminalShortcutAction,
  { type: 'sendInput' } | { type: 'trackNativeOptionDeadKey' } | { type: 'switchInputSource' }
>

// Terminal actions a command list can run without a key; paste and native chat stay on their keys.
export const TERMINAL_COMMAND_ACTIONS: Partial<Record<KeybindingActionId, TerminalCommandAction>> =
  {
    'terminal.copySelection': { type: 'copySelection' },
    'terminal.selectAll': { type: 'selectAll' },
    'terminal.copySessionId': { type: 'copySessionId' },
    'terminal.search': { type: 'toggleSearch' },
    'terminal.clear': { type: 'clearActivePane' },
    'terminal.focusNextPane': { type: 'focusPane', direction: 'next' },
    'terminal.focusPreviousPane': { type: 'focusPane', direction: 'previous' },
    'terminal.equalizePaneSizes': { type: 'equalizePaneSizes' },
    'terminal.expandPane': { type: 'toggleExpandActivePane' },
    'terminal.setTitle': { type: 'setTitle' },
    'terminal.clearPaneTitle': { type: 'clearPaneTitle' },
    'terminal.closePane': { type: 'closeActivePane' },
    'terminal.splitRight': { type: 'splitActivePane', direction: 'vertical' },
    'terminal.splitDown': { type: 'splitActivePane', direction: 'horizontal' }
  }

/** An active terminal tab's keyboard owner, callable by action instead of by key. */
export type TerminalCommandTarget = {
  tabId: string
  getScope: () => HTMLElement | null
  /** `focusTarget` picks the pane, as a key from that pane's xterm would. Returns whether it acted. */
  run: (action: TerminalShortcutAction, focusTarget: Element | null) => boolean
}

const targets = new Set<TerminalCommandTarget>()

export function registerTerminalCommandTarget(target: TerminalCommandTarget): () => void {
  targets.add(target)
  return () => {
    targets.delete(target)
  }
}

export function isTerminalCommandTargetRegistered(target: TerminalCommandTarget): boolean {
  return targets.has(target)
}

/** The terminal tab holding `element`, else the front terminal tab `fallbackTabId`. */
export function findTerminalCommandTarget(
  element: Element | null,
  fallbackTabId: string | null
): TerminalCommandTarget | null {
  let fallback: TerminalCommandTarget | null = null
  for (const target of targets) {
    if (element && target.getScope()?.contains(element)) {
      return target
    }
    if (target.tabId === fallbackTabId) {
      fallback = target
    }
  }
  return fallback
}
