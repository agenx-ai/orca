import { editorBufferSiblingViewIds } from '@/store/slices/editor/buffers/editor-buffer-views'
import { attemptEditorFileSave } from '../save/commands/editor-file-save-attempt'
import { requestEditorUntitledSave } from '../panel/untitled-rename/untitled-file-rename-request'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { editorBufferIdOfView } from '@/store/slices/editor/buffers/editor-buffer-views'
import { shouldPersistWorkspaceSession } from '@/lib/workspace/persistence/workspace-session'
import { canAutoSaveOpenFile } from './editor-autosave'
import {
  flushEditorViewsForSave,
  flushPendingEditorBuffer,
  hasPendingEditorBufferChange
} from '../save/flush/editor-pending-flush'
import { translate } from '@/i18n/i18n'
import {
  dirtySavePathKey,
  getDuplicateDirtySavePaths,
  restartSaveTargets
} from './editor-autosave-state-projections'
import type { AppStoreApi, EditorSaveQueue } from '../save/queue/editor-save-queue-contract'
import type {
  EditorPrepareHotExitDetail,
  EditorSaveDirtyFilesDetail
} from '../../../../../shared/editor/saving/editor-save-events'

type EditorRestartSaveHandlerOptions = {
  store: AppStoreApi
  queueSave: EditorSaveQueue['queueSave']
  settleFileSaves: EditorSaveQueue['settleFileSaves']
  confirmConversion?: (file: OpenFile) => Promise<boolean>
}

export function createEditorRestartSaveHandlers({
  store,
  queueSave,
  settleFileSaves,
  confirmConversion
}: EditorRestartSaveHandlerOptions): {
  handleSaveDirtyFiles: (event: Event) => Promise<void>
  handlePrepareHotExit: (event: Event) => Promise<void>
} {
  const getLatestWritableContent = (file: OpenFile): string | null => {
    return store.getState().editorDrafts[file.id] ?? null
  }

  const saveAllInteractively = async (detail: EditorSaveDirtyFilesDetail): Promise<void> => {
    const flushFailures = new Set<string>()
    for (const file of restartSaveTargets(store.getState())) {
      try {
        flushPendingEditorBuffer(store.getState(), file.id)
      } catch (error) {
        flushFailures.add(file.id)
        console.error('[editor] flushing changes for Save All failed', error)
      }
    }

    const state = store.getState()
    const targets = restartSaveTargets(state)
    const conflicts = new Set(getDuplicateDirtySavePaths(state, targets))
    let saved = 0
    for (const file of targets) {
      if (
        conflicts.has(dirtySavePathKey(state, file)) ||
        flushFailures.has(file.id) ||
        !canAutoSaveOpenFile(file)
      ) {
        continue
      }
      try {
        const didSave = file.isUntitled
          ? await requestEditorUntitledSave(file.id)
          : await attemptEditorFileSave(
              { fileId: file.id },
              confirmConversion ? () => confirmConversion(file) : undefined
            )
        if (
          didSave &&
          !store.getState().openFiles.some((tab) => tab.id === file.id && tab.isDirty)
        ) {
          saved += 1
        }
      } catch (error) {
        console.error('[editor] Save All failed for a file', error)
      }
    }

    if (saved === targets.length) {
      detail.resolve()
      return
    }
    const counts = { saved, total: targets.length }
    detail.reject(
      conflicts.size > 0
        ? translate(
            'editor.saveAll.conflicts',
            'Save All: {{saved}} of {{total}} editors saved. Files with separate drafts were skipped; save them individually.',
            counts
          )
        : translate(
            'editor.saveAll.incomplete',
            'Save All: {{saved}} of {{total}} editors saved.',
            counts
          )
    )
  }

  const handleSaveDirtyFiles = async (event: Event): Promise<void> => {
    const detail = (event as CustomEvent<EditorSaveDirtyFilesDetail>).detail
    if (!detail) {
      return
    }

    try {
      detail.claim()
      if (detail.interactive) {
        await saveAllInteractively(detail)
        return
      }

      const dirtyFiles = restartSaveTargets(store.getState())
      const unsupportedDirtyFiles = dirtyFiles.filter((file) => !canAutoSaveOpenFile(file))
      if (unsupportedDirtyFiles.length > 0) {
        detail.reject('Some unsaved editor changes cannot be auto-saved before restart.')
        return
      }

      for (const file of dirtyFiles) {
        flushPendingEditorBuffer(store.getState(), file.id)
      }

      const duplicateDirtySavePaths = getDuplicateDirtySavePaths(store.getState(), dirtyFiles)
      if (duplicateDirtySavePaths.length > 0) {
        // Different dirty records can share a path; refuse restart rather than choose an implicit save winner.
        detail.reject(
          'Some unsaved files are open in multiple dirty tabs. Save them manually before restarting.'
        )
        return
      }

      const results = await Promise.all(
        dirtyFiles.map(async (file) => {
          const content = getLatestWritableContent(file)
          if (content === null) {
            throw new Error(`Missing editor buffer for ${file.relativePath}`)
          }
          return queueSave(file, content, 'restart')
        })
      )
      if (results.some((result) => result !== 'written')) {
        detail.reject('Some unsaved files were not saved. Review them before restarting.')
        return
      }
      detail.resolve()
    } catch (error) {
      detail.reject(String((error as Error)?.message ?? error))
    }
  }

  const handlePrepareHotExit = async (event: Event): Promise<void> => {
    const detail = (event as CustomEvent<EditorPrepareHotExitDetail>).detail
    if (!detail) {
      return
    }

    try {
      detail.claim()

      const initialState = store.getState()
      const viewsByBuffer = new Map(
        initialState.openFiles.map((file) => [editorBufferIdOfView(initialState, file.id), file.id])
      )
      const flushed = await Promise.all(
        Array.from(viewsByBuffer.values(), (fileId) =>
          flushEditorViewsForSave(store.getState, fileId)
        )
      )
      if (flushed.some((result) => !result)) {
        detail.reject('An editor still has pending changes. Finish editing before restarting.')
        return
      }

      const initiallyDirtyFiles = store.getState().openFiles.filter((file) => file.isDirty)
      await Promise.all(initiallyDirtyFiles.map((file) => settleFileSaves(file.id, false)))

      const state = store.getState()
      if (state.openFiles.some((file) => hasPendingEditorBufferChange(state, file.id))) {
        detail.reject('An editor still has pending changes. Finish editing before restarting.')
        return
      }
      const dirtyFiles = state.openFiles.filter((file) => file.isDirty)
      const unsupportedDirtyFiles = dirtyFiles.filter(
        (file) =>
          file.mode !== 'edit' ||
          file.comparisonSourceLost ||
          (file.comparisonView &&
            !editorBufferSiblingViewIds(state, file.id).some((id) =>
              state.openFiles.some(
                (view) => view.id === id && !view.comparisonView && !view.readOnly
              )
            ))
      )
      if (unsupportedDirtyFiles.length > 0) {
        detail.reject('Some unsaved editor changes cannot be backed up before restart.')
        return
      }

      for (const file of dirtyFiles) {
        if (state.editorDrafts[file.id] === undefined) {
          throw new Error(`Missing editor buffer for ${file.relativePath}`)
        }
      }

      if (dirtyFiles.length > 0 && !shouldPersistWorkspaceSession(state)) {
        detail.reject(
          'Unsaved editor changes cannot be backed up until workspace restore finishes.'
        )
        return
      }

      // Resolve only after saving; preload unloads immediately and App owns the combined restart/update checkpoint.
      detail.resolve()
    } catch (error) {
      detail.reject(String((error as Error)?.message ?? error))
    }
  }

  return { handleSaveDirtyFiles, handlePrepareHotExit }
}
