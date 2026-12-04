import { useSyncExternalStore } from 'react'
import type { editor, languages } from 'monaco-editor'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { selectFloatingWorkspacePanelVisible } from '@/store/workspaces/floating/floating-workspace-panel-selector'
import { isEditorTabContentType } from '@/store/slices/editor/tabs/editor-tab-content-type'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'

/** A mounted file editor the status bar and command palette can act on. */
export type ActiveTextEditor = {
  editor: editor.IStandaloneCodeEditor
  fileId: string
  readOnly: boolean
  /** Mounted in the floating workspace panel rather than the main workspace. */
  floating: boolean
  /** Registered languages, supplied by the editor so readers stay free of the Monaco runtime. */
  listLanguages: () => languages.ILanguageExtensionPoint[]
}

// Most recently focused first, so the editor used last wins among the ones on screen.
let entries: readonly ActiveTextEditor[] = []
const listeners = new Set<() => void>()

function publish(next: readonly ActiveTextEditor[]): void {
  entries = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function registerActiveTextEditor(entry: ActiveTextEditor): () => void {
  const promote = (): void => {
    if (entries[0] !== entry) {
      publish([entry, ...entries.filter((candidate) => candidate !== entry)])
    }
  }
  // A mounted editor ranks first only once it takes focus, so one mounting in the background
  // never displaces the editor in use.
  if (entry.editor.hasTextFocus()) {
    promote()
  } else {
    publish([...entries, entry])
  }
  const focusSubscription = entry.editor.onDidFocusEditorText(promote)
  return () => {
    focusSubscription.dispose()
    publish(entries.filter((candidate) => candidate !== entry))
  }
}

export function isActiveTextEditorRegistered(entry: ActiveTextEditor): boolean {
  return entries.includes(entry)
}

function selectMainEditorFileId(state: AppState): string | null {
  return state.activeTabType === 'editor' ? state.activeFileId : null
}

function selectFloatingEditorFileId(state: AppState): string | null {
  if (!selectFloatingWorkspacePanelVisible(state)) {
    return null
  }
  const tab = state.getActiveTab(FLOATING_TERMINAL_WORKTREE_ID)
  return tab && isEditorTabContentType(tab.contentType) ? tab.entityId : null
}

function resolveActiveTextEditor(
  list: readonly ActiveTextEditor[],
  mainFileId: string | null,
  floatingFileId: string | null
): ActiveTextEditor | null {
  return (
    list.find((entry) => entry.fileId === (entry.floating ? floatingFileId : mainFileId)) ?? null
  )
}

export function getActiveTextEditor(): ActiveTextEditor | null {
  const state = useAppStore.getState()
  return resolveActiveTextEditor(
    entries,
    selectMainEditorFileId(state),
    selectFloatingEditorFileId(state)
  )
}

/**
 * The editor holding `element`, else the front editor on the surface (main or floating) that holds
 * it. Without an element, the last focused front editor on either surface.
 */
export function findTextEditorForFocus(
  element: Element | null,
  floating: boolean
): ActiveTextEditor | null {
  if (!element) {
    return getActiveTextEditor()
  }
  const owner = entries.find((entry) => entry.editor.getContainerDomNode().contains(element))
  if (owner) {
    return owner
  }
  const state = useAppStore.getState()
  const fileId = floating ? selectFloatingEditorFileId(state) : selectMainEditorFileId(state)
  return entries.find((entry) => entry.floating === floating && entry.fileId === fileId) ?? null
}

/** The last focused text editor among the main and floating front tabs, or null when neither is one. */
export function useActiveTextEditor(): ActiveTextEditor | null {
  const list = useSyncExternalStore(subscribe, () => entries)
  const mainFileId = useAppStore(selectMainEditorFileId)
  const floatingFileId = useAppStore(selectFloatingEditorFileId)
  return resolveActiveTextEditor(list, mainFileId, floatingFileId)
}
