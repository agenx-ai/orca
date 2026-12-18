import { KEYBINDING_DEFINITIONS } from '../../../../shared/keybindings/definitions'
import { getEffectiveKeybindingsForDefinition } from '../../../../shared/keybindings/effective'
import { windowShortcutActionForId } from '../../../../shared/keybindings/window-shortcut-action-by-id'
import { PLUGIN_COMMAND_ALIAS_ACTION_IDS } from '../../../../shared/plugins/contributions/plugin-command-actions'
import type {
  KeybindingActionId,
  KeybindingDefinition,
  KeybindingOverrides
} from '../../../../shared/keybindings/types'
import { dispatchAppCommand } from '@/lib/app-commands/app-command-dispatch'
import {
  localizedKeybindingGroup,
  localizedKeybindingTitle
} from '@/components/settings/shortcuts/keybinding-title-copy'
import { TERMINAL_COMMAND_ACTIONS } from '@/components/terminal-pane/input/keyboard/terminal-command-targets'
import {
  dispatchSyntheticKeyDown,
  syntheticKeyInitForBinding,
  type SyntheticKeyInit
} from './command-palette-key-event'
import { recordCommandPaletteRun } from './command-palette-history'
import { EDITOR_COMMAND_ACTIONS } from './command-palette-editor-actions'
import {
  commandKeyTarget,
  liveTargetEditor,
  liveTargetTerminal,
  type CommandPaletteTarget
} from './command-palette-target'

// The keys of `createAppCommandHandlers`: actions Orca runs without a key event.
const APP_COMMAND_ACTION_IDS = new Set<string>([
  ...PLUGIN_COMMAND_ALIAS_ACTION_IDS,
  'sidebar.childWorkspaces.toggle',
  'view.plugins',
  'editor.saveAll'
])

// Digit ranges run one of many targets, held chords need a key release, and the palette is itself.
const UNLISTED_ACTION_IDS = new Set<string>([
  'app.commandPalette',
  'app.forceReload',
  'voice.dictation',
  'tab.previousRecent',
  'workspace.selectByIndex',
  'tab.selectByIndex'
])

// Editor chords whose owner listens on the window for the editor panel, so a pressed chord on the
// panel reaches it without passing through Monaco.
const EDITOR_KEY_ACTION_IDS = new Set<string>([
  'editor.markdownPreview',
  'editor.toggleChangesView'
])

// Tab chords only the main workspace's owner handles; pressed in the floating panel they would act
// on the main workspace.
const MAIN_ONLY_TAB_ACTION_IDS = new Set<string>([
  'tab.closeAll',
  'tab.reopenClosed',
  'tab.newBrowserSplitRight',
  'tab.newSimulator'
])

// Tab chords only the floating panel's owner handles.
const FLOATING_ONLY_TAB_ACTION_IDS = new Set<string>(['tab.openMarkdown'])

type CommandRunner =
  | { kind: 'app' }
  | { kind: 'window' }
  | { kind: 'editor' }
  | { kind: 'terminal' }
  | { kind: 'key'; init: SyntheticKeyInit; scope: KeybindingDefinition['scope'] }

export type CommandPaletteCommand = {
  id: KeybindingActionId
  title: string
  group: string
  keywords: string[]
  runner: CommandRunner
}

export type CommandPaletteContext = {
  platform: NodeJS.Platform
  overrides: KeybindingOverrides
  /** The web client has no desktop main process to run window chords. */
  webClient: boolean
  /** The captured focus is in the floating workspace panel. */
  floating: boolean
  editor: boolean
  terminal: boolean
  /** Ties localized titles and groups to the current language for memoized callers. */
  languageRevision?: number
}

function keyRunner(
  definition: KeybindingDefinition,
  context: CommandPaletteContext
): CommandRunner | null {
  const tabsSafe =
    definition.scope === 'tabs' &&
    !(context.floating ? MAIN_ONLY_TAB_ACTION_IDS : FLOATING_ONLY_TAB_ACTION_IDS).has(definition.id)
  const keySafe =
    definition.scope === 'global' ||
    tabsSafe ||
    (definition.scope === 'editor' && context.editor && EDITOR_KEY_ACTION_IDS.has(definition.id))
  if (!keySafe) {
    return null
  }
  for (const binding of getEffectiveKeybindingsForDefinition(
    definition,
    context.platform,
    context.overrides
  )) {
    const init = syntheticKeyInitForBinding(binding, context.platform)
    if (init) {
      return { kind: 'key', init, scope: definition.scope }
    }
  }
  return null
}

function commandRunner(
  definition: KeybindingDefinition,
  context: CommandPaletteContext
): CommandRunner | null {
  const { id } = definition
  if (APP_COMMAND_ACTION_IDS.has(id)) {
    return { kind: 'app' }
  }
  if (windowShortcutActionForId(id)) {
    return context.webClient ? null : { kind: 'window' }
  }
  if (EDITOR_COMMAND_ACTIONS[id]) {
    return context.editor ? { kind: 'editor' } : null
  }
  if (TERMINAL_COMMAND_ACTIONS[id]) {
    return context.terminal ? { kind: 'terminal' } : null
  }
  // Everything else is owned by whoever handles its chord, so the palette presses that chord.
  return keyRunner(definition, context)
}

/** Every action the palette can run on the captured surface, sorted by title. */
export function listCommandPaletteCommands(
  context: CommandPaletteContext
): CommandPaletteCommand[] {
  const commands: CommandPaletteCommand[] = []
  for (const definition of KEYBINDING_DEFINITIONS) {
    if (UNLISTED_ACTION_IDS.has(definition.id)) {
      continue
    }
    const runner = commandRunner(definition, context)
    if (!runner) {
      continue
    }
    const title = localizedKeybindingTitle(definition)
    const group = localizedKeybindingGroup(definition.group)
    commands.push({
      id: definition.id,
      title,
      group,
      keywords: [title, definition.title, group, definition.group, ...definition.searchKeywords],
      runner
    })
  }
  return commands.sort((a, b) => a.title.localeCompare(b.title))
}

function runCommand(command: CommandPaletteCommand, target: CommandPaletteTarget): boolean {
  const { id, runner } = command
  if (runner.kind === 'app') {
    return dispatchAppCommand(id, 'command-palette')
  }
  if (runner.kind === 'window') {
    // Main only relays the action back to its window-level owner and has no result to report.
    window.api.ui.runWindowShortcutAction(id)
    return true
  }
  if (runner.kind === 'editor' || (runner.kind === 'key' && runner.scope === 'editor')) {
    const editor = liveTargetEditor(target)
    if (!editor) {
      return false
    }
    if (runner.kind === 'key') {
      return dispatchSyntheticKeyDown(
        commandKeyTarget(editor.editor.getContainerDomNode()),
        runner.init
      )
    }
    return EDITOR_COMMAND_ACTIONS[id]?.(editor) ?? false
  }
  if (runner.kind === 'terminal') {
    const terminal = liveTargetTerminal(target)
    const action = TERMINAL_COMMAND_ACTIONS[id]
    if (!terminal || !action) {
      return false
    }
    return terminal.run(action, target.focus)
  }
  // Closing acts on the tab holding the captured focus; once that node is gone, so is its tab.
  if (id === 'tab.close' && target.focus && !target.focus.isConnected) {
    return false
  }
  // Pressed beside the captured focus, so floating-panel and editor-panel owners still find it.
  return dispatchSyntheticKeyDown(commandKeyTarget(target.focus), runner.init)
}

/** Runs once the palette has closed and focus is back on the captured surface. */
export function runCommandPaletteCommand(
  command: CommandPaletteCommand,
  target: CommandPaletteTarget
): void {
  // Recently used lists only commands that actually ran.
  if (runCommand(command, target)) {
    recordCommandPaletteRun(command.id)
  }
}
