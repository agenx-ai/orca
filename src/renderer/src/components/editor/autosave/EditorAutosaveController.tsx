import { useContext, useEffect, type JSX } from 'react'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { getRuntimeTargetForFileOwner } from '@/lib/files/access/file-owner-runtime-target'
import { getConnectionIdFromState } from '@/lib/workspace/ownership/connection-owner-resolution'
import { findFirstIndexedWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner-index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { UntitledFileRenameDialog } from '../panel/untitled-rename/UntitledFileRenameDialog'
import { getUntitledFileRoot } from '../panel/untitled-rename/untitled-file-rename-path'
import { useUntitledFileRename } from '../panel/untitled-rename/useUntitledFileRename'
import { confirmEditorUtf8Conversion } from '../save/commands/editor-file-save-attempt'
import { useAppStore } from '@/store/index'
import { attachEditorAutosaveController } from './editor-autosave-controller'
import { attachRestoredTabConflictScan } from '../external-changes/editor-restored-tab-conflict-scan'

export default function EditorAutosaveController(): JSX.Element {
  const confirm = useContext(ConfirmationDialogContext)
  const { renameDialogFile, renameError, closeRenameDialog, handleRenameConfirm } =
    useUntitledFileRename()
  // Unresolved owners must not fall back to this machine’s folder picker.
  const disableRenameBrowse = useAppStore(
    (state) =>
      !!renameDialogFile &&
      (getRuntimeTargetForFileOwner(
        state,
        renameDialogFile.worktreeId,
        renameDialogFile.runtimeEnvironmentId
      )?.kind !== 'local' ||
        !!getConnectionIdFromState(state, renameDialogFile.worktreeId))
  )
  const renameWorktreePath = useAppStore((state) =>
    renameDialogFile
      ? getUntitledFileRoot(
          renameDialogFile,
          findFirstIndexedWorktree(selectWorktreesByRepo(state), renameDialogFile.worktreeId)?.path
        )
      : ''
  )
  useEffect(() => {
    // Keep autosave and quit coordination alive across tab switches without retaining the full panel.
    const detachAutosave = attachEditorAutosaveController(
      useAppStore,
      confirm ? (file) => confirmEditorUtf8Conversion(confirm, file.filePath) : undefined
    )
    // Check restored dirty tabs before any panel mounts, or autosave could overwrite offline agent edits.
    const detachConflictScan = attachRestoredTabConflictScan(useAppStore)
    return () => {
      detachAutosave()
      detachConflictScan()
    }
  }, [confirm])

  // Save All can need the existing naming dialog even when no editor pane is mounted.
  return (
    <UntitledFileRenameDialog
      open={renameDialogFile !== null}
      currentName={renameDialogFile?.relativePath ?? ''}
      worktreePath={renameWorktreePath}
      disableBrowse={disableRenameBrowse}
      externalError={renameError}
      onClose={closeRenameDialog}
      onConfirm={handleRenameConfirm}
    />
  )
}
