import type { editor } from 'monaco-editor'
import { useAppStore } from '@/store/index'
import { getFocusedLineBlame } from './git-blame-line-store'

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
export function isActiveBlamePane(ed: editor.IStandaloneCodeEditor, fileId: string): boolean {
  const current = getFocusedLineBlame()
  return (
    ed.hasTextFocus() ||
    current?.ownerId === ed.getId() ||
    (useAppStore.getState().activeFileId === fileId &&
      (!current || current.fileId !== fileId || current.released))
  )
}
