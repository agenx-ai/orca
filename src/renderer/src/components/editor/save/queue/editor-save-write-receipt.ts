import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { FileWriteResult } from '../../../../../../shared/file-write/file-write-disk-precondition'
import {
  ORCA_EDITOR_FILE_SAVED_EVENT,
  type EditorFileSavedDetail
} from '../../autosave/editor-autosave'
import { clearSelfWrite } from '../../external-changes/editor-self-write-registry'
import type { EditorSaveResult, EditorSaveTrigger } from './editor-save-disk-precondition'
import type { AppStoreApi } from './editor-save-queue-contract'
import { markEditorSaveRefusal, settleEditorRecordAfterWrite } from './editor-save-rebaseline'
import type { EditorSaveRequest } from './editor-save-slots'
import { sameEditorSaveResource } from './editor-save-writer-view'

export function applyEditorSaveWriteReceipt({
  store,
  writer,
  source,
  recordViewIds,
  writeResult,
  trigger,
  content,
  generation,
  textForBaselineReturn
}: {
  store: AppStoreApi
  writer: OpenFile
  source: OpenFile
  recordViewIds: readonly string[]
  writeResult: FileWriteResult
  trigger: EditorSaveTrigger
  content: string
  generation: EditorSaveRequest['discardGeneration']
  textForBaselineReturn: (viewId: string) => string | undefined
}): EditorSaveResult {
  if (generation.sourceLost || !writeResult.ok || writeResult.unchanged) {
    clearSelfWrite(writer.filePath, writer.runtimeEnvironmentId)
  }
  if (generation.sourceLost) {
    return 'blocked-stale'
  }
  if (!writeResult.ok) {
    // Explicit saves request conversion rather than suspending autosave.
    if (writeResult.diskConflict === 'not-utf8' && trigger === 'user') {
      return 'not-utf8'
    }
    const current = store.getState()
    const entitled = current.openFiles.find(
      (file) => recordViewIds.includes(file.id) && sameEditorSaveResource(current, source, file)
    )
    if (entitled) {
      markEditorSaveRefusal(current, entitled, writeResult.diskConflict)
    }
    return writeResult.diskConflict === 'not-utf8' ? 'failed' : 'blocked-stale'
  }

  const settledViewIds = settleEditorRecordAfterWrite(
    store,
    recordViewIds,
    source,
    content,
    generation.discarded,
    textForBaselineReturn
  )
  if (settledViewIds.length > 0) {
    window.dispatchEvent(
      new CustomEvent<EditorFileSavedDetail>(ORCA_EDITOR_FILE_SAVED_EVENT, {
        detail: {
          fileId: settledViewIds.includes(writer.id) ? writer.id : settledViewIds[0],
          content,
          recordViewIds: settledViewIds
        }
      })
    )
  }
  return 'written'
}
