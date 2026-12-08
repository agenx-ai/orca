import type { KeybindingDefinition } from './types'
import { platformBindings } from './definitions-support'

export const KEYBINDING_DEFINITION_CORE_5: readonly KeybindingDefinition[] = [
  {
    id: 'editor.saveAll',
    title: 'Save All',
    group: 'Editors',
    scope: 'global',
    searchKeywords: ['editor', 'save all'],
    defaultBindings: platformBindings([])
  },
  // Why: VS Code's Show All Commands chord; Monaco keeps F1 for its own editor command list.
  // Yield the new default if the user already bound Mod+Shift+P to another action.
  {
    id: 'app.commandPalette',
    title: 'Show All Commands',
    group: 'Global',
    scope: 'global',
    searchKeywords: ['shortcut', 'global', 'command palette', 'commands', 'actions', 'run'],
    defaultBindings: platformBindings(['Mod+Shift+P']),
    implicitDefaultYields: true
  },
  // Why: VS Code's editor chord; `tab.openMarkdown` shares it but has no owner inside an editor.
  {
    id: 'editor.goToSymbol',
    title: 'Go to Symbol in Editor',
    group: 'Editors',
    scope: 'editor',
    searchKeywords: ['shortcut', 'editor', 'symbol', 'outline', 'go to', 'navigate'],
    defaultBindings: platformBindings(['Mod+Shift+O'])
  }
]
