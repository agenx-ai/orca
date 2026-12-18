import { useAppStore } from '@/store/index'
import {
  editorBufferIdOfView,
  editorBufferSiblingViewIds,
  isLastEditorBufferView
} from '@/store/slices/editor/buffers/editor-buffer-views'
import { editorTabBufferViews } from '@/store/slices/editor/buffers/editor-comparison-views'
import { editorClosingDirtyViews } from '@/store/slices/editor/tabs/editor-tab-close-target'
import { discardEditorGenerations } from './editor-discard-epoch'
import { requestEditorSaveQuiesce } from '../../autosave/editor-autosave'
import { flushPendingEditorBuffer } from './editor-pending-flush'

/** Discard only the last view’s unsaved record; return an autosave hold release for use after tab cleanup. */
export async function discardEditorBuffer(
  fileId: string,
  closing?: ReadonlySet<string>
): Promise<() => void> {
  let release = (): void => {}
  const before = useAppStore.getState()
  if (
    closing
      ? !editorBufferSiblingViewIds(before, fileId).every((id) => closing.has(id))
      : !isLastEditorBufferView(before, fileId)
  ) {
    return release
  }
  // Fence pending edits before flushing so intentional discards stay silent.
  discardEditorGenerations(
    editorBufferIdOfView(before, fileId),
    editorBufferSiblingViewIds(before, fileId)
  )
  try {
    flushPendingEditorBuffer(useAppStore.getState(), fileId)
  } catch (error) {
    console.warn('Pending edit flush failed before discard', error)
  }
  const state = useAppStore.getState()
  state.markFileDirty(fileId, false)
  // Leftover drafts make closeFile retain never-saved untitled placeholders on disk.
  state.clearEditorDraft(fileId)
  try {
    release = await requestEditorSaveQuiesce({ fileId, discard: true })
  } catch (error) {
    console.warn('Autosave settle failed before discard', error)
  }
  return release
}

/** "Don't Save": drop unsaved edits, let saves already writing finish, then close the tab. */
export async function discardEditorFileChangesAndClose(
  fileId: string,
  tabId?: string
): Promise<void> {
  const state = useAppStore.getState()
  const file = state.openFiles.find((candidate) => candidate.id === fileId)
  const releases = file?.fileComparison
    ? await Promise.all(
        editorClosingDirtyViews(state, fileId, tabId).map((view) =>
          discardEditorBuffer(
            view.id,
            new Set(editorTabBufferViews(state.openFiles, fileId).map(({ id }) => id))
          )
        )
      )
    : [await discardEditorBuffer(fileId)]
  try {
    if (tabId) {
      useAppStore.getState().closeUnifiedTab(tabId, { discardUnsavedDraft: true })
    } else {
      useAppStore.getState().closeFile(fileId, { discardUnsavedDraft: true })
    }
  } finally {
    releases.forEach((release) => release())
  }
}
