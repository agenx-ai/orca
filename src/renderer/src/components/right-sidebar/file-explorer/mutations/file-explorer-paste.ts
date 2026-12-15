import { toast } from 'sonner'
import type { ConfirmationDialogContextValue } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { translate } from '@/i18n/i18n'
import { basename } from '@/lib/path'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { deleteRuntimePath } from '@/runtime/files/mutations/runtime-file-mutation-client'
import type { DirEntry } from '../../../../../../shared/file-listing/directory-entry'
import type { TreeNode } from '../tree/file-explorer-types'
import { captureFileExplorerOperationGuard } from '../navigation/file-explorer-operation-owner'
import type { FileExplorerPasteTarget } from './file-explorer-clipboard'
import {
  copyFileExplorerPathTo,
  copyFileExplorerPathToDir,
  fileExplorerOperationContext,
  FileExplorerIncompleteCopyError,
  findFreeFileExplorerName,
  type FileExplorerCopyRequest
} from './file-explorer-path-copy'
import { commitFileExplorerOp, getFileExplorerHistoryMark } from './fileExplorerUndoRedo'
import type { FileExplorerMoveDrop } from './useFileExplorerMoveDrop'

type PasteRun = {
  worktreeId: string
  worktreePath: string
  targets: readonly FileExplorerPasteTarget[]
  refreshDir: (dirPath: string) => Promise<void>
}

function reportPasteFailure(err: unknown, name: string): void {
  if (err instanceof FileExplorerIncompleteCopyError) {
    toast.error(
      translate(
        'fileExplorer.clipboard.incompleteCopy',
        "Failed to paste '{{name}}'. The partial copy '{{path}}' could not be removed and is incomplete.",
        { name, path: err.destination }
      )
    )
    return
  }
  toast.error(
    extractIpcErrorMessage(
      err,
      translate('fileExplorer.clipboard.pasteFailed', "Failed to paste '{{name}}'.", { name })
    )
  )
}

export function reportFileExplorerPasteIntoSource(): void {
  toast.error(
    translate(
      'fileExplorer.clipboard.pasteIntoSource',
      'File to paste is an ancestor of the destination folder'
    )
  )
}

async function refreshDirs(
  dirs: Iterable<string>,
  refreshDir: (dirPath: string) => Promise<void>
): Promise<void> {
  // Refresh failures must not report an already-successful paste as failed.
  await Promise.all([...new Set(dirs)].map((dir) => refreshDir(dir).catch(() => {})))
}

type CreatedCopy = FileExplorerCopyRequest & { destination: string; destDir: string }

/** Undo deletes the copies by path, so changes made inside them since go too; ask first like VS Code. */
function confirmUndoPasteCopies(
  created: readonly CreatedCopy[],
  confirm: ConfirmationDialogContextValue
): Promise<boolean> {
  return confirm({
    title: translate('fileExplorer.clipboard.undoPasteTitle', 'Undo Paste'),
    description:
      created.length === 1
        ? translate(
            'fileExplorer.clipboard.undoPasteOne',
            "Undo pasting '{{name}}'? The pasted copy will be deleted.",
            { name: basename(created[0].destination) }
          )
        : translate(
            'fileExplorer.clipboard.undoPasteMany',
            'Undo pasting {{count}} items? The pasted copies will be deleted.',
            {
              count: created.length,
              defaultValue_one: 'Undo pasting {{count}} item? The pasted copy will be deleted.'
            }
          ),
    confirmLabel: translate('fileExplorer.clipboard.undoPasteConfirm', 'Undo'),
    confirmVariant: 'destructive'
  })
}

/** One undo step for the whole paste: undo removes the copies it made, redo makes them again. */
function commitPasteCopiesUndo(
  historyMark: number,
  created: readonly CreatedCopy[],
  refreshDir: (dirPath: string) => Promise<void>,
  confirm: ConfirmationDialogContextValue
): void {
  const destDirs = created.map((copy) => copy.destDir)
  commitFileExplorerOp(historyMark, {
    confirmUndo: () => confirmUndoPasteCopies(created, confirm),
    undo: async () => {
      for (const copy of created.toReversed()) {
        copy.guard.assertCurrent()
        await deleteRuntimePath(copy.context, copy.destination, copy.isDirectory)
      }
      await refreshDirs(destDirs, refreshDir)
    },
    redo: async () => {
      for (const copy of created) {
        await copyFileExplorerPathTo(copy)
      }
      await refreshDirs(destDirs, refreshDir)
    }
  })
}

export async function pasteFileExplorerCopies({
  worktreeId,
  worktreePath,
  targets,
  refreshDir,
  listDir,
  confirm
}: PasteRun & {
  listDir: (dirPath: string) => Promise<DirEntry[]>
  confirm: ConfirmationDialogContextValue
}): Promise<void> {
  const historyMark = getFileExplorerHistoryMark()
  const created: CreatedCopy[] = []
  let skippedSymlinks = 0
  for (const { source, destDir } of targets) {
    try {
      const guard = captureFileExplorerOperationGuard(worktreeId, source.operationOwner)
      const request: FileExplorerCopyRequest = {
        context: fileExplorerOperationContext(worktreeId, worktreePath, guard),
        guard,
        sourcePath: source.path,
        isDirectory: source.isDirectory,
        isSymlink: source.isSymlink,
        listDir
      }
      const outcome = await copyFileExplorerPathToDir({ ...request, destDir })
      skippedSymlinks += outcome.skippedSymlinks
      if (outcome.destination) {
        created.push({ ...request, destination: outcome.destination, destDir })
      }
    } catch (err) {
      reportPasteFailure(err, source.name)
    }
  }
  if (skippedSymlinks > 0) {
    toast.warning(
      translate('fileExplorer.clipboard.skippedSymlinks', 'Skipped {{count}} symlinks.', {
        count: skippedSymlinks,
        defaultValue_one: 'Skipped {{count}} symlink.'
      })
    )
  }
  if (created.length > 0) {
    commitPasteCopiesUndo(historyMark, created, refreshDir, confirm)
  }
  await refreshDirs(
    targets.map((target) => target.destDir),
    refreshDir
  )
}

/** Moves one source at a time so same-named sources each get their own free name; returns the ones not moved. */
export async function pasteFileExplorerMoves({
  worktreeId,
  worktreePath,
  targets,
  moveDrop
}: Omit<PasteRun, 'refreshDir'> & { moveDrop: FileExplorerMoveDrop }): Promise<TreeNode[]> {
  const failed: TreeNode[] = []
  for (const { source, destDir } of targets) {
    try {
      const guard = captureFileExplorerOperationGuard(worktreeId, source.operationOwner)
      const context = fileExplorerOperationContext(worktreeId, worktreePath, guard)
      const freeName = async (): Promise<string> =>
        (await findFreeFileExplorerName(context, source.path, destDir, source.isDirectory)).name
      const moved = await moveDrop(source.path, destDir, {
        targetName: await freeName(),
        sourceOwner: source.operationOwner,
        nextFreeName: freeName
      })
      if (!moved) {
        failed.push(source)
      }
    } catch (err) {
      reportPasteFailure(err, source.name)
      failed.push(source)
    }
  }
  return failed
}
