import { createNonSecureContextUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import type { FileComparison, OpenFile } from '../types/open-file'
import {
  editorBufferIdOfView,
  editorBufferSiblingViewIds,
  type EditorBufferViewIndex
} from './editor-buffer-views'

export function findLostComparisonRecords(
  state: { openFiles: readonly OpenFile[] } & EditorBufferViewIndex,
  deletedViewIds: readonly string[]
): Map<string, string> {
  const deletedRecords = new Set(deletedViewIds.map((id) => editorBufferIdOfView(state, id)))
  const lost = new Map<string, string>()
  for (const file of state.openFiles) {
    if (file.comparisonView && !file.comparisonSourceLost) {
      const recordId = editorBufferIdOfView(state, file.id)
      if (deletedRecords.has(recordId)) {
        lost.set(recordId, file.id)
      }
    }
  }
  return lost
}

export function createComparisonView(
  comparisonId: string,
  side: keyof FileComparison,
  source: FileComparison[keyof FileComparison]
): OpenFile {
  return {
    ...source,
    id: `comparison-view:${createNonSecureContextUuid()}`,
    comparisonView: { comparisonId, side },
    mode: 'edit',
    isDirty: false
  }
}

export function createComparisonViews(
  comparisonId: string,
  comparison?: FileComparison
): OpenFile[] {
  return comparison
    ? (['left', 'right'] as const).map((side) =>
        createComparisonView(comparisonId, side, comparison[side])
      )
    : []
}

export function comparisonViews(files: readonly OpenFile[], comparisonId: string): OpenFile[] {
  return files.filter((file) => file.comparisonView?.comparisonId === comparisonId)
}

export function editorTabBufferViews(files: readonly OpenFile[], fileId: string): OpenFile[] {
  const file = files.find((candidate) => candidate.id === fileId)
  return file?.fileComparison ? comparisonViews(files, fileId) : file ? [file] : []
}

export function closingDirtyEditorViews(
  state: { openFiles: readonly OpenFile[] } & EditorBufferViewIndex,
  fileId: string
): OpenFile[] {
  const views = editorTabBufferViews(state.openFiles, fileId)
  const closing = new Set(views.map((view) => view.id))
  const records = new Set<string>()
  return views.filter((view) => {
    const record = editorBufferIdOfView(state, view.id)
    if (
      view.isDirty &&
      !records.has(record) &&
      editorBufferSiblingViewIds(state, view.id).every((id) => closing.has(id))
    ) {
      records.add(record)
      return true
    }
    return false
  })
}
