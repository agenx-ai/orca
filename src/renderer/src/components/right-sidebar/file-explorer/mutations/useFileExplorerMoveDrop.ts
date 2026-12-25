import { fileExplorerOwnerReadOnly } from '../tree/file-explorer-types'
import { useCallback } from 'react'
import { toast } from 'sonner'
import { basename, dirname, joinPath } from '@/lib/path'
import { executeOpenEditorPathMove } from '@/lib/editor/file-operations/execute-open-editor-path-move'
import { commitFileExplorerOp, getFileExplorerHistoryMark } from './fileExplorerUndoRedo'
import type { FileExplorerOperationOwner } from '../tree/file-explorer-types'
import { captureFileExplorerOperationGuard } from '../navigation/file-explorer-operation-owner'
import { translate } from '@/i18n/i18n'
import { isPathInsideOrEqual } from '../../../../../../shared/file-access/cross-platform-path'
import { isEexistError } from './file-explorer-path-copy'

function extractIpcErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) {
    return fallback
  }
  const match = err.message.match(/Error invoking remote method '[^']*': (?:Error: )?(.+)/)
  return match ? match[1] : err.message
}

const MAX_EEXIST_RETRIES = 10

/** A dragged path inside another dragged folder moves with it; a range over a compact row selects both. */
export function topLevelMovePaths(paths: readonly string[]): string[] {
  return paths.filter(
    (path) => !paths.some((other) => other !== path && isPathInsideOrEqual(other, path))
  )
}

/** Kept outside the hook: React Compiler cannot lower a throw inside try/catch. */
async function moveWithFreeNameRetry(
  move: (toPath: string) => Promise<void>,
  destDir: string,
  initialPath: string,
  nextFreeName: (() => Promise<string>) | undefined
): Promise<string> {
  let toPath = initialPath
  for (let retries = 0; ; retries += 1) {
    try {
      await move(toPath)
      return toPath
    } catch (err) {
      if (!nextFreeName || !isEexistError(err) || retries >= MAX_EEXIST_RETRIES) {
        throw err
      }
      toPath = joinPath(destDir, await nextFreeName())
    }
  }
}

export type FileExplorerMoveOptions = {
  /** Paste's deconflicted name; a drag keeps the source's. */
  targetName?: string
  /** A pasted Cut source may be hidden by now; its mark kept the owner. */
  sourceOwner?: FileExplorerOperationOwner
  /** Picks another name when the target name was claimed after it was chosen. */
  nextFreeName?: () => Promise<string>
}

/** Resolves true once the move is done; failures are already reported. */
export type FileExplorerMoveDrop = (
  sourcePath: string,
  destDir: string,
  options?: FileExplorerMoveOptions
) => Promise<boolean>

type UseFileExplorerMoveDropParams = {
  worktreePath: string | null
  activeWorktreeId: string | null
  refreshDir: (dirPath: string) => Promise<void>
  getOperationOwnerForPath: (path: string) => FileExplorerOperationOwner | undefined
  setDropTargetDir: (dir: string | null) => void
}

export function useFileExplorerMoveDrop({
  worktreePath,
  activeWorktreeId,
  refreshDir,
  getOperationOwnerForPath,
  setDropTargetDir
}: UseFileExplorerMoveDropParams): FileExplorerMoveDrop {
  return useCallback(
    async (sourcePath, destDir, options = {}) => {
      if (!worktreePath || !activeWorktreeId) {
        return false
      }
      const fileName = basename(sourcePath),
        sourceDir = dirname(sourcePath)

      setDropTargetDir(null)

      if (sourceDir === destDir) {
        return false
      }
      if (
        destDir === sourcePath ||
        destDir.startsWith(`${sourcePath}/`) ||
        destDir.startsWith(`${sourcePath}\\`)
      ) {
        return false
      }

      const operationOwner = options.sourceOwner ?? getOperationOwnerForPath(sourcePath)
      if (fileExplorerOwnerReadOnly(operationOwner)) {
        return false
      }
      const targetPath = joinPath(destDir, options.targetName ?? fileName)

      const historyMark = getFileExplorerHistoryMark()
      try {
        const operationGuard = captureFileExplorerOperationGuard(activeWorktreeId, operationOwner)
        const operationRoute = operationGuard.route
        const fileContext = {
          target: operationRoute.target,
          worktreeId: activeWorktreeId,
          worktreePath,
          connectionId: operationRoute.connectionId,
          expectedExecutionHostId: operationRoute.expectedExecutionHostId,
          expectedSshTargetId: operationRoute.expectedSshTargetId,
          expectedSshConnectionGeneration: operationRoute.expectedSshConnectionGeneration
        }
        const movedTo = await moveWithFreeNameRetry(
          async (toPath) => {
            operationGuard.assertCurrent()
            await executeOpenEditorPathMove({
              context: fileContext,
              fromPath: sourcePath,
              toPath,
              worktreeId: activeWorktreeId,
              worktreePath
            })
          },
          destDir,
          targetPath,
          options.nextFreeName
        )
        commitFileExplorerOp(historyMark, {
          undo: async () => {
            operationGuard.assertCurrent()
            await executeOpenEditorPathMove({
              context: fileContext,
              fromPath: movedTo,
              toPath: sourcePath,
              worktreeId: activeWorktreeId,
              worktreePath
            })
            await Promise.all([refreshDir(destDir), refreshDir(sourceDir)])
          },
          redo: async () => {
            operationGuard.assertCurrent()
            await executeOpenEditorPathMove({
              context: fileContext,
              fromPath: sourcePath,
              toPath: movedTo,
              worktreeId: activeWorktreeId,
              worktreePath
            })
            await Promise.all([refreshDir(sourceDir), refreshDir(destDir)])
          }
        })
      } catch (err) {
        toast.error(
          extractIpcErrorMessage(
            err,
            translate('components.toastFallbacks.fileMoveFailed', "Failed to move '{{name}}'.", {
              name: fileName
            })
          )
        )
        return false
      }
      await Promise.all([refreshDir(sourceDir), refreshDir(destDir)])
      return true
    },
    [worktreePath, activeWorktreeId, refreshDir, getOperationOwnerForPath, setDropTargetDir]
  )
}
