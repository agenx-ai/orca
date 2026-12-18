import { fileExplorerOwnerReadOnly } from '../tree/file-explorer-types'
import { getRelativePathInsideRoot } from '@/lib/path'
import { useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { importExternalPathsToRuntime } from '@/runtime/files/imports/runtime-file-import-client'
import type { PreparedDroppedPaths } from '../../../../../../shared/file-import/native-file-drop-preparation'
import {
  createOsFileDropSequence,
  useOsFileDropOwner,
  type OsFileDropSequence
} from '@/lib/files/drop/use-os-file-drop-owner'
import { getNativeFileDropRejectionMessage } from '@/lib/files/drop/native-file-drop-rejection-message'
import {
  describeSharedDropFailureReason,
  describeSharedDropSkipReason
} from '@/lib/files/drop/drop-skip-reason-copy'
import type { FileExplorerOperationOwner } from '../tree/file-explorer-types'
import {
  captureFileExplorerOperationGuard,
  type FileExplorerOperationGuard
} from '../navigation/file-explorer-operation-owner'
import { runWithFinally } from '@/lib/run-with-finally'
import { dropFileExplorerHistoryThrough, getFileExplorerHistoryMark } from './fileExplorerUndoRedo'

export const FILE_EXPLORER_DROP_DIR_ATTRIBUTE = 'data-file-explorer-drop-dir'

const importSequencesByWorktree = new Map<string, OsFileDropSequence>()

export function getFileExplorerImportSequence(worktreeId: string): OsFileDropSequence {
  let sequence = importSequencesByWorktree.get(worktreeId)
  if (!sequence) {
    sequence = createOsFileDropSequence()
    importSequencesByWorktree.set(worktreeId, sequence)
  }
  return sequence
}

type UseFileExplorerImportParams = {
  worktreeId: string | null
  worktreePath: string | null
  displayRootPath?: string | null
  refreshDir: (dirPath: string) => Promise<void>
  clearNativeDragState: () => void
  setSelectedPath: (path: string | null) => void
  operationOwner?: FileExplorerOperationOwner
}

export type FileExplorerImportDestination =
  | {
      worktreeId: string
      worktreePath: string
      destinationDir: string
      guard: FileExplorerOperationGuard
      historyMark: number
    }
  | { error: unknown }

export function captureFileExplorerImportDestination({
  worktreeId,
  worktreePath,
  destinationDir,
  operationOwner
}: {
  worktreeId: string
  worktreePath: string
  destinationDir: string
  operationOwner?: FileExplorerOperationOwner
}): FileExplorerImportDestination {
  try {
    const guard = captureFileExplorerOperationGuard(worktreeId, operationOwner)
    return {
      worktreeId,
      worktreePath,
      destinationDir,
      guard,
      historyMark: getFileExplorerHistoryMark()
    }
  } catch (error) {
    return { error }
  }
}

export function reportFileExplorerImportError(err: unknown): void {
  console.warn('[file-explorer] drop import failed', err)
  toast.error(
    extractIpcErrorMessage(
      err,
      translate(
        'auto.components.right.sidebar.useFileExplorerImport.importFailed',
        'Failed to import files.'
      )
    )
  )
}

export async function importPreparedFileExplorerPaths(
  prepared: PreparedDroppedPaths,
  destination: FileExplorerImportDestination | null | undefined,
  {
    refreshDir,
    getShownScope,
    setSelectedPath,
    onBeforeImport
  }: {
    refreshDir: (dirPath: string) => Promise<void>
    getShownScope: () => { worktreeId: string | null; displayRootPath: string | null }
    setSelectedPath: (path: string | null) => void
    onBeforeImport?: (destinationDir: string) => void
  }
): Promise<void> {
  for (const failure of prepared.failures) {
    const message = getNativeFileDropRejectionMessage(failure)
    toast.error(message.title, { description: message.description })
  }
  if (!destination || prepared.paths.length === 0) {
    if (prepared.paths.length > 0) {
      console.warn('[file-explorer] drop discarded: no folder took it')
    }
    return
  }
  if ('error' in destination) {
    reportFileExplorerImportError(destination.error)
    return
  }
  try {
    const { destinationDir, guard } = destination
    guard.assertCurrent()
    onBeforeImport?.(destinationDir)
    const { results } = await importExternalPathsToRuntime(
      {
        target: guard.route.target,
        worktreeId: destination.worktreeId,
        worktreePath: destination.worktreePath,
        connectionId: guard.route.connectionId,
        expectedExecutionHostId: guard.route.expectedExecutionHostId,
        expectedSshTargetId: guard.route.expectedSshTargetId,
        expectedSshConnectionGeneration: guard.route.expectedSshConnectionGeneration
      },
      prepared.paths,
      destinationDir,
      { assertCurrent: guard.assertCurrent, wake: true }
    )

    const imported = results.filter((r) => r.status === 'imported')
    if (imported.length > 0) {
      dropFileExplorerHistoryThrough(destination.historyMark)
    }
    await refreshDir(destinationDir)

    // Select the first import without full reveal; watcher refreshes could otherwise move the viewport away from the drop.
    const skipped = results.filter((r) => r.status === 'skipped')
    const failed = results.filter((r) => r.status === 'failed')

    const shown = getShownScope()
    if (
      imported.length > 0 &&
      shown.worktreeId === destination.worktreeId &&
      getRelativePathInsideRoot(imported[0].destPath, shown.displayRootPath) !== null
    ) {
      setSelectedPath(imported[0].destPath)
    }

    if (failed.length > 0) {
      toast.error(
        translate(
          'auto.components.right.sidebar.useFileExplorerImport.importFailedCount',
          'Failed to import {{count}} files.',
          { count: failed.length, defaultValue_one: 'Failed to import {{count}} file.' }
        ),
        { description: describeSharedDropFailureReason(failed) }
      )
    } else if (skipped.length > 0 && imported.length === 0) {
      toast.error(
        translate(
          'auto.components.right.sidebar.useFileExplorerImport.importSkippedCount',
          'Skipped {{count}} files.',
          { count: skipped.length, defaultValue_one: 'Skipped {{count}} file.' }
        ),
        { description: describeSharedDropSkipReason(skipped) }
      )
    }
  } catch (err) {
    reportFileExplorerImportError(err)
  }
}

function readDropDir(root: HTMLElement | null, target: EventTarget | null): string | null {
  const row =
    target instanceof Element ? target.closest(`[${FILE_EXPLORER_DROP_DIR_ATTRIBUTE}]`) : null
  return row && root?.contains(row) ? row.getAttribute(FILE_EXPLORER_DROP_DIR_ATTRIBUTE) : null
}

export function useFileExplorerImport({
  worktreeId,
  worktreePath,
  displayRootPath = worktreePath,
  refreshDir,
  clearNativeDragState,
  setSelectedPath,
  operationOwner
}: UseFileExplorerImportParams): (root: HTMLElement | null) => void {
  const rootRef = useRef<HTMLElement | null>(null)
  const [fallbackSequence] = useState(createOsFileDropSequence)
  const sequence = worktreeId ? getFileExplorerImportSequence(worktreeId) : fallbackSequence
  // Read committed scope after import so speculative navigation cannot select into the wrong workspace.
  const shownRef = useRef({ worktreeId, displayRootPath })
  useLayoutEffect(() => {
    shownRef.current = { worktreeId, displayRootPath }
  }, [worktreeId, displayRootPath])
  const resolveDropDir = (event: DragEvent): string | null => {
    // Hidden/search files views have no worktreePath; a read-only folder takes no files.
    if (
      !worktreeId ||
      !worktreePath ||
      !displayRootPath ||
      fileExplorerOwnerReadOnly(operationOwner)
    ) {
      return null
    }
    const dir = readDropDir(rootRef.current, event.target) ?? displayRootPath
    return getRelativePathInsideRoot(dir, displayRootPath) === null ? null : dir
  }

  return useOsFileDropOwner<FileExplorerImportDestination | null>(rootRef, {
    consumer: 'main-reader',
    sequence,
    canAccept: (event) => resolveDropDir(event) !== null,
    captureDestination: (event) => {
      const destinationDir = resolveDropDir(event)
      if (!destinationDir || !worktreeId || !worktreePath) {
        return null
      }
      return captureFileExplorerImportDestination({
        worktreeId,
        worktreePath,
        destinationDir,
        operationOwner
      })
    },
    onDrop: async (prepared, { destination }) => {
      await runWithFinally(
        () =>
          importPreparedFileExplorerPaths(prepared, destination, {
            refreshDir,
            getShownScope: () => shownRef.current,
            setSelectedPath
          }),
        () => clearNativeDragState()
      )
    }
  })
}
