import { useCallback, useEffect, useRef, useState } from 'react'
import { translate } from '@/i18n/i18n'
import { dirname, joinPath } from '@/lib/path'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { createRuntimePath } from '@/runtime/files/mutations/runtime-file-mutation-client'
import { runtimePathExists } from '@/runtime/files/metadata/runtime-file-metadata-client'
import { executeOpenEditorPathMove } from '@/lib/editor/file-operations/execute-open-editor-path-move'
import { acquireEditorFileOperation } from '@/lib/editor/file-operations/editor-file-operation-owner'
import { requestEditorFileSave, requestEditorSaveQuiesce } from '../../autosave/editor-autosave'
import { getUntitledFileRoot } from './untitled-file-rename-path'
import {
  ORCA_EDITOR_SAVE_UNTITLED_EVENT,
  type EditorSaveUntitledDetail
} from './untitled-file-rename-request'

export function useUntitledFileRename() {
  const [renameDialogFile, setRenameDialogFile] = useState<OpenFile | null>(null)
  const [renameError, setRenameError] = useState<string | null>(null)
  const pendingResult = useRef<EditorSaveUntitledDetail['resolve'] | null>(null)
  const saving = useRef(false)

  useEffect(() => {
    const handleRequest = (event: Event): void => {
      if (!(event instanceof CustomEvent) || pendingResult.current) {
        return
      }
      const { fileId, resolve }: EditorSaveUntitledDetail = event.detail
      const file = useAppStore.getState().openFiles.find((openFile) => openFile.id === fileId)
      if (!file?.isUntitled) {
        return
      }
      event.preventDefault()
      pendingResult.current = resolve
      setRenameDialogFile(file)
    }
    window.addEventListener(ORCA_EDITOR_SAVE_UNTITLED_EVENT, handleRequest)
    return () => {
      window.removeEventListener(ORCA_EDITOR_SAVE_UNTITLED_EVENT, handleRequest)
      pendingResult.current?.(false)
      pendingResult.current = null
    }
  }, [])

  const finishRename = useCallback((saved: boolean): void => {
    setRenameDialogFile(null)
    setRenameError(null)
    pendingResult.current?.(saved)
    pendingResult.current = null
  }, [])

  const closeRenameDialog = useCallback((): void => {
    if (!saving.current) {
      finishRename(false)
    }
  }, [finishRename])

  const handleRenameConfirm = useCallback(
    async (newRelPath: string) => {
      if (!renameDialogFile || saving.current) {
        return
      }
      saving.current = true
      await runWithFinally(
        async () => {
          try {
            const oldPath = renameDialogFile.filePath
            const worktreeRoot = getUntitledFileRoot(renameDialogFile)
            const newPath = joinPath(worktreeRoot, newRelPath)
            const acquisition = acquireEditorFileOperation(useAppStore.getState, renameDialogFile)
            const fileContext = { ...acquisition.mutationContext(), worktreePath: worktreeRoot }

            const destinationExists =
              newPath !== oldPath && (await runtimePathExists(fileContext, newPath))
            acquisition.assertCurrent()
            if (destinationExists) {
              setRenameError(
                translate(
                  'auto.components.editor.UntitledFileRenameDialog.nameTaken',
                  'A file with that name already exists'
                )
              )
              return
            }

            await requestEditorSaveQuiesce({ fileId: renameDialogFile.id })
            acquisition.assertCurrent()
            const draft = useAppStore.getState().editorDrafts[renameDialogFile.id]
            if (draft !== undefined) {
              try {
                await requestEditorFileSave({ fileId: renameDialogFile.id, fallbackContent: draft })
              } catch {
                setRenameError(
                  translate(
                    'auto.components.editor.UntitledFileRenameDialog.saveFailed',
                    'Failed to save file'
                  )
                )
                return
              }
            }

            acquisition.assertCurrent()
            if (newPath === oldPath) {
              useAppStore.getState().clearUntitled(renameDialogFile.id)
              finishRename(true)
              return
            }

            const newDir = dirname(newPath)
            if (newDir !== worktreeRoot && !(await runtimePathExists(fileContext, newDir))) {
              acquisition.assertCurrent()
              await createRuntimePath(fileContext, newDir, 'directory')
            }
            acquisition.assertCurrent()

            // Retarget the untitled tab in place (the coordinator's rekey consumes
            // its untitled status on this explicit rename), instead of close+reopen.
            await executeOpenEditorPathMove({
              context: fileContext,
              fromPath: oldPath,
              toPath: newPath,
              worktreeId: renameDialogFile.worktreeId,
              worktreePath: worktreeRoot
            })
            finishRename(true)
          } catch (err) {
            setRenameError(err instanceof Error ? err.message : 'Failed to rename file')
          }
        },
        () => {
          saving.current = false
        }
      )
    },
    [finishRename, renameDialogFile]
  )

  return { renameDialogFile, renameError, closeRenameDialog, handleRenameConfirm }
}
