import { useAppStore } from '@/store/index'
import { isEventTargetInsideFloatingWorkspacePanel } from '@/components/floating-terminal/workspace/floating-workspace-terminal-actions'
import {
  findTextEditorForFocus,
  isActiveTextEditorRegistered,
  type ActiveTextEditor
} from '@/components/editor/monaco/active-text-editor-registry'
import {
  findTerminalCommandTarget,
  isTerminalCommandTargetRegistered,
  type TerminalCommandTarget
} from '@/components/terminal-pane/input/keyboard/terminal-command-targets'

/** What the palette acts on, captured when it opens because the palette's own input takes focus. */
export type CommandPaletteTarget = {
  focus: HTMLElement | null
  /** The focus was in the floating workspace panel. */
  floating: boolean
  editor: ActiveTextEditor | null
  terminal: TerminalCommandTarget | null
}

export const NO_COMMAND_PALETTE_TARGET: CommandPaletteTarget = {
  focus: null,
  floating: false,
  editor: null,
  terminal: null
}

export function captureCommandPaletteTarget(focus: Element | null): CommandPaletteTarget {
  const element = focus instanceof HTMLElement && focus !== document.body ? focus : null
  const state = useAppStore.getState()
  const floating = isEventTargetInsideFloatingWorkspacePanel(element)
  // Without terminal focus, terminal commands act on the main front terminal, never across from
  // the floating panel.
  const frontTerminalTabId =
    state.activeTabType === 'terminal' && state.activeWorktreeId && !floating
      ? (state.activeTabIdByWorktree[state.activeWorktreeId] ?? state.activeTabId)
      : null
  return {
    focus: element,
    floating,
    editor: findTextEditorForFocus(element, floating),
    terminal: findTerminalCommandTarget(element, frontTerminalTabId)
  }
}

/** The captured editor, unless it closed while the palette was open. */
export function liveTargetEditor(target: CommandPaletteTarget): ActiveTextEditor | null {
  return target.editor && isActiveTextEditorRegistered(target.editor) ? target.editor : null
}

export function liveTargetTerminal(target: CommandPaletteTarget): TerminalCommandTarget | null {
  return target.terminal && isTerminalCommandTargetRegistered(target.terminal)
    ? target.terminal
    : null
}

// Elements whose own key listeners would take a pressed chord as input: Monaco, xterm, text fields.
const KEY_INPUT_OWNER_SELECTOR =
  '[data-keybinding-context], .xterm, input, textarea, select, [contenteditable=""], [contenteditable="true"]'

/**
 * The nearest ancestor of `element` outside every key-input owner, so a pressed chord reaches the
 * app's window and pane owners (which read the target to find the surface) but is never typed.
 */
export function commandKeyTarget(element: Element | null): Element {
  let node = element?.isConnected ? element : null
  for (
    let owner = node?.closest(KEY_INPUT_OWNER_SELECTOR) ?? null;
    node && owner;
    owner = node?.closest(KEY_INPUT_OWNER_SELECTOR) ?? null
  ) {
    node = owner.parentElement
  }
  return node ?? document.body
}
