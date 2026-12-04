import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import type { UISliceContextual } from '@/store/slices/ui/ui-slice-contract-contextual'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { getKeybindingContext } from '@/lib/app-commands/app-command-handlers'
import { keybindingMatchesAction } from '../../../../../shared/keybindings/matching'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'

// Confirmations and form/wizard dialogs that hold unsaved input or require an explicit decision.
const QUICK_OPEN_BLOCKED_MODALS: ReadonlySet<UISliceContextual['activeModal']> = new Set([
  'create-worktree',
  'edit-meta',
  'delete-worktree',
  'preserved-branch-review',
  'forget-ssh-workspace',
  'confirm-add-project-from-folder',
  'confirm-non-git-folder',
  'confirm-remove-folder',
  'confirm-sleep-twin',
  'confirm-orca-yaml-hooks',
  'add-repo',
  'worktree-visibility',
  'new-workspace-composer',
  'workspace-cleanup',
  'node-dist-mirror',
  'bot-templates'
])

/** Open Quick Open when the terminal workspace view has an active worktree and no confirmation/input dialog blocks it. */
export function openQuickOpenFromShortcut(): boolean {
  const store = useAppStore.getState()
  if (store.activeView !== 'terminal' || store.activeWorktreeId === null) {
    return false
  }
  if (store.activeModal === 'quick-open') {
    return true
  }
  if (QUICK_OPEN_BLOCKED_MODALS.has(store.activeModal)) {
    return false
  }
  store.openModal('quick-open')
  return true
}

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
      if (openQuickOpenFromShortcut()) {
        event.preventDefault()
      }
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => {
      removeAppKeyListener('keydown', onKeyDown)
    }
  }, [])
}
