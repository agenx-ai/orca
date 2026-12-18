import { useAppStore } from '@/store'
import { editorBufferIdOfView } from '@/store/slices/editor/buffers/editor-buffer-views'
import { findLostComparisonRecords } from '@/store/slices/editor/buffers/editor-comparison-views'
import { loseEditorSaveSource } from '../../save/flush/editor-discard-epoch'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { basename } from '@/lib/path'
import { normalizeRuntimePathForComparison } from '../../../../../../shared/file-access/cross-platform-path'
import type { FsChangedPayload } from '../../../../../../shared/file-watch/filesystem-change-event'

export function hasRenameCorrelatedCreate(
  payload: FsChangedPayload,
  worktreeId: string,
  deletedOpenEditorIds: string[],
  openFiles: OpenFile[]
): boolean {
  if (deletedOpenEditorIds.length === 0) {
    return false
  }
  const deletedIdSet = new Set(deletedOpenEditorIds)
  const deletedBasenames = new Set<string>()
  for (const file of openFiles) {
    if (
      file.worktreeId !== worktreeId ||
      (file.mode !== 'edit' && file.mode !== 'markdown-preview') ||
      !deletedIdSet.has(file.id)
    ) {
      continue
    }
    deletedBasenames.add(basename(file.filePath))
  }
  if (deletedBasenames.size === 0) {
    return false
  }
  return payload.events.some(
    (event) =>
      event.kind === 'create' &&
      event.isDirectory !== true &&
      deletedBasenames.has(basename(event.absolutePath))
  )
}

export type PendingDelete = {
  fileId: string
  /** Absent below a deleted folder: that batch's shared timer settles the tab from disk. */
  timer?: ReturnType<typeof setTimeout>
}

export function cancelRecreatedEditorDeletes(
  payload: FsChangedPayload,
  createOrUpdatePaths: ReadonlyMap<string, string>,
  pending: Map<string, PendingDelete>,
  keyOf: (path: string) => string
): void {
  if (pending.size === 0) {
    return
  }
  const ids = payload.events.flatMap((event) => {
    if (event.kind !== 'create' || event.isDirectory === true) {
      return []
    }
    const id = pending.get(keyOf(normalizeRuntimePathForComparison(event.absolutePath)))?.fileId
    return id === undefined ? [] : [id]
  })
  // Split delete/create batches invalidate comparison sources just like a paired batch does.
  loseComparisonSources(ids)
  for (const path of createOrUpdatePaths.keys()) {
    const key = keyOf(path)
    const existing = pending.get(key)
    if (existing) {
      clearTimeout(existing.timer)
      pending.delete(key)
    }
  }
}

export function loseComparisonSources(deletedViewIds: readonly string[]): void {
  if (deletedViewIds.length === 0) {
    return
  }
  const state = useAppStore.getState()
  const lost = findLostComparisonRecords(state, deletedViewIds)
  if (lost.size === 0) {
    return
  }
  // A queued save must not follow a reused tab ID, even after all the lost views close.
  for (const recordId of lost.keys()) {
    loseEditorSaveSource(recordId)
  }
  useAppStore.setState({
    openFiles: state.openFiles.map((file) => {
      const comparisonSourceLost = lost.get(editorBufferIdOfView(state, file.id))
      return comparisonSourceLost
        ? {
            ...file,
            comparisonSourceLost,
            ...(file.comparisonView && {
              comparisonView: { ...file.comparisonView, sourceLost: true }
            })
          }
        : file
    })
  })
}
