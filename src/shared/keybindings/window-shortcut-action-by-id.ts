import type { WindowShortcutAction } from './window-shortcut-policy'

/**
 * The window action main runs for a chord of `actionId`, so a command list can run it without a key.
 * Digit ranges, held chords (dictation, recent tab) and Force Reload are left to their keys.
 */
export function windowShortcutActionForId(actionId: string): WindowShortcutAction | null {
  switch (actionId) {
    case 'zoom.in':
      return { type: 'zoom', direction: 'in' }
    case 'zoom.out':
      return { type: 'zoom', direction: 'out' }
    case 'zoom.reset':
      return { type: 'zoom', direction: 'reset' }
    case 'app.settings':
      return { type: 'openSettings' }
    case 'worktree.palette':
      return { type: 'toggleWorktreePalette' }
    case 'worktree.quickOpen':
      return { type: 'toggleQuickOpen' }
    case 'floatingTerminal.toggle':
      return { type: 'toggleFloatingTerminal' }
    case 'tab.openQuickCommandsMenu':
      return { type: 'toggleQuickCommandsMenu' }
    case 'workspace.create':
      return { type: 'openNewWorkspace' }
    case 'dashboard.toggle':
      return { type: 'toggleAgentDashboard' }
    default:
      return null
  }
}
