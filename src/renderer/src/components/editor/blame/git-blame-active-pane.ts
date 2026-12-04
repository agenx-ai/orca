import type { editor } from 'monaco-editor'
import { useAppStore } from '@/store/index'
import { getFocusedLineBlame, releaseFocusedLineBlame } from './git-blame-line-store'

type ActivePaneOwner = { ownerId: string; fileId: string }

let activePaneOwner: ActivePaneOwner | null = null
const activePaneListeners = new Set<(ownerId: string | null) => void>()

function notifyActivePaneListeners(ownerId: string | null): void {
  for (const listener of activePaneListeners) {
    listener(ownerId)
  }
}

/** Claims inline-blame ownership for the focused editor and notifies other mounted panes to clear. */
export function claimActiveBlamePane(ownerId: string, fileId: string): void {
  if (activePaneOwner?.ownerId === ownerId && activePaneOwner.fileId === fileId) {
    return
  }
  activePaneOwner = { ownerId, fileId }
  notifyActivePaneListeners(ownerId)
}

/** Releases inline-blame ownership when the owning editor unmounts so a sibling split can take over. */
export function releaseActiveBlamePane(ownerId: string): void {
  if (activePaneOwner?.ownerId !== ownerId) {
    return
  }
  activePaneOwner = null
  notifyActivePaneListeners(null)
}

export function subscribeActiveBlamePane(listener: (ownerId: string | null) => void): () => void {
  activePaneListeners.add(listener)
  return () => {
    activePaneListeners.delete(listener)
  }
}

/**
 * The status bar shows blame only for the front editor tab; a terminal or browser in front keeps
 * the remembered file id.
 */
export function isBlameFrontFile(
  state: { activeTabType: string; activeFileId: string | null },
  fileId: string
): boolean {
  return state.activeTabType === 'editor' && state.activeFileId === fileId
}

/**
 * The focused pane is active; the active file also takes over from another file or a closed tab,
 * but never from a live split pane of itself.
 */
export function isActiveBlamePane(
  ed: Pick<editor.IStandaloneCodeEditor, 'getId' | 'hasTextFocus'>,
  fileId: string
): boolean {
  if (ed.hasTextFocus()) {
    return true
  }
  const activeFileId = useAppStore.getState().activeFileId
  if (activeFileId !== null && activeFileId !== fileId) {
    return false
  }
  if (activePaneOwner && activePaneOwner.fileId === fileId) {
    return activePaneOwner.ownerId === ed.getId()
  }
  const current = getFocusedLineBlame()
  return (
    current?.ownerId === ed.getId() ||
    (activeFileId === fileId && (!current || current.fileId !== fileId || current.released))
  )
}

/**
 * Claims the active pane when `ed` has or gains text focus, and runs `update` when another
 * editor claims it so this split clears its inline blame right away. Disposing releases both.
 */
export function attachActiveBlamePane(
  ed: editor.IStandaloneCodeEditor,
  ownerId: string,
  fileId: string,
  update: () => void
): { dispose: () => void } {
  if (ed.hasTextFocus()) {
    claimActiveBlamePane(ownerId, fileId)
  }
  const focus = ed.onDidFocusEditorText(() => claimActiveBlamePane(ownerId, fileId))
  const unsubscribe = subscribeActiveBlamePane((nextOwnerId) => {
    if (nextOwnerId !== ownerId) {
      update()
    }
  })
  return {
    dispose: () => {
      focus.dispose()
      unsubscribe()
      // Dimmed, not cleared: the next active editor takes it over without the status bar shifting.
      // Released before the pane so sibling splits notified below see the previous owner released.
      releaseFocusedLineBlame(ownerId)
      releaseActiveBlamePane(ownerId)
    }
  }
}
