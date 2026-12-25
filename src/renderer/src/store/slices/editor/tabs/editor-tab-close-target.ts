import type { OpenFile } from '../types/open-file'
import type { AppState } from '../../../types'
import type { Tab } from '../../../../../../shared/workspace-layout/tab-groups/tab-types'
import { editorBufferIdOfView, editorBufferSiblingViewIds } from '../buffers/editor-buffer-views'
import { closingDirtyEditorViews, editorTabBufferViews } from '../buffers/editor-comparison-views'
import {
  editorContentIsReferenced,
  editorPlacementIndex,
  openFileIndex
} from './workspace-editor-files'
import { isEditorTabContentType } from './editor-tab-content-type'
import { hasPendingEntityTab } from '@/runtime/workspace-layout/intents/layout-owner-pending-tabs'

export function editorCloseTarget(state: AppState, id: string) {
  const candidate = editorPlacementIndex(state.unifiedTabsByWorktree).tabById.get(id)
  const tab = candidate && isEditorTabContentType(candidate.contentType) ? candidate : undefined
  const file = openFileIndex(state.openFiles).get(tab?.entityId ?? id)
  return { file, tab }
}

export function editorClosingDirtyViews(
  state: AppState,
  fileId: string,
  tabId?: string
): OpenFile[] {
  if (tabId) {
    const tab = editorCloseTarget(state, tabId).tab
    if (tab?.entityId !== fileId || editorContentIsReferenced(state, fileId, tabId)) {
      return []
    }
  }
  return closingDirtyEditorViews(state, fileId)
}

export function editorTabNeedsSavePrompt(state: AppState, tab: Tab): boolean {
  return editorClosingDirtyViews(state, tab.entityId, tab.id).length > 0
}

/** Reserve one final placement when the batch removes a dirty buffer's last editable views. */
export function editorTabsNeedingSavePrompt(state: AppState, tabs: readonly Tab[]): Set<string> {
  const selected = new Set(tabs.map((tab) => tab.id))
  const lastByBuffer = new Map<string, { tab: Tab; viewId: string }>()
  for (const tab of tabs) {
    for (const view of editorTabBufferViews(state.openFiles, tab.entityId)) {
      lastByBuffer.set(editorBufferIdOfView(state, view.id), { tab, viewId: view.id })
    }
  }
  const references = editorPlacementIndex(state.unifiedTabsByWorktree).tabIdsByEntityId
  const prompts = new Set<string>()
  const files = openFileIndex(state.openFiles)
  for (const { tab, viewId } of lastByBuffer.values()) {
    const siblings = editorBufferSiblingViewIds(state, viewId)
    if (
      siblings.some((id) => files.get(id)?.isDirty) &&
      siblings.every((fileId) => {
        const entityId = files.get(fileId)?.comparisonView?.comparisonId ?? fileId
        return (
          !hasPendingEntityTab(null, entityId) &&
          [...(references.get(entityId) ?? [])].every((id) => selected.has(id))
        )
      })
    ) {
      prompts.add(tab.id)
    }
  }
  return prompts
}

export function findAdjacentOpenFileId(
  files: readonly OpenFile[],
  closedFileIds: ReadonlySet<string>,
  preferredFileId: string | null
): string | null {
  const preferredIndex = files.findIndex((file) => file.id === preferredFileId)
  const nextFile = files
    .slice(Math.max(preferredIndex + 1, 0))
    .find((file) => !closedFileIds.has(file.id))
  if (nextFile) {
    return nextFile.id
  }
  return (
    files
      .slice(0, Math.max(preferredIndex, 0))
      .toReversed()
      .find((file) => !closedFileIds.has(file.id))?.id ?? null
  )
}
