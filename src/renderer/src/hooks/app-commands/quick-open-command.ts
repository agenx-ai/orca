import type { AppState } from '../../store/types'

// Confirmations and form/wizard dialogs that hold unsaved input or require an explicit decision.
const QUICK_OPEN_BLOCKED_MODALS: ReadonlySet<AppState['activeModal']> = new Set([
  'create-worktree',
  'edit-meta',
  'delete-worktree',
  'preserved-branch-review',
  'forget-ssh-workspace',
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

export function toggleQuickOpenFromShortcut(
  state: Pick<
    AppState,
    'activeModal' | 'activeView' | 'activeWorktreeId' | 'openModal' | 'closeModal'
  >
): boolean {
  if (state.activeModal === 'quick-open') {
    state.closeModal()
    return true
  }
  if (
    state.activeView !== 'terminal' ||
    state.activeWorktreeId === null ||
    QUICK_OPEN_BLOCKED_MODALS.has(state.activeModal)
  ) {
    return false
  }
  state.openModal('quick-open')
  return true
}
