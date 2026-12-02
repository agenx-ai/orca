import { useCallback } from 'react'
import { toast } from 'sonner'
import { basename, dirname } from '@/lib/path'
import type { TreeNode } from '../tree/file-explorer-types'
import { captureFileExplorerOperationGuard } from '../navigation/file-explorer-operation-owner'
import { translate } from '@/i18n/i18n'
import { copyFileExplorerPathToDir, fileExplorerOperationContext } from './file-explorer-path-copy'

/** Strip Electron invoke error wrappers before showing the underlying message. */
function extractIpcErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) {
    return fallback
  }
  const match = err.message.match(/Error invoking remote method '[^']*': (?:Error: )?(.+)/)
  return match ? match[1] : err.message
}

type UseFileDuplicateParams = {
  activeWorktreeId: string | null
  worktreePath: string | null
  refreshDir: (dirPath: string) => Promise<void>
}

export function useFileDuplicate({
  activeWorktreeId,
  worktreePath,
  refreshDir
}: UseFileDuplicateParams): (node: TreeNode) => void {
  return useCallback(
    (node: TreeNode) => {
      if (node.isDirectory || !worktreePath) {
        return
      }
      const dir = dirname(node.path)
      const name = basename(node.path)

      const run = async (): Promise<void> => {
        let operationGuard
        try {
          operationGuard = captureFileExplorerOperationGuard(activeWorktreeId, node.operationOwner)
        } catch (err) {
          toast.error(
            extractIpcErrorMessage(
              err,
              translate(
                'components.toastFallbacks.fileDuplicateFailed',
                "Failed to duplicate '{{name}}'.",
                { name }
              )
            )
          )
          return
        }
        try {
          await copyFileExplorerPathToDir({
            context: fileExplorerOperationContext(activeWorktreeId, worktreePath, operationGuard),
            guard: operationGuard,
            sourcePath: node.path,
            isDirectory: false,
            destDir: dir,
            listDir: async () => []
          })
        } catch (err) {
          toast.error(
            extractIpcErrorMessage(
              err,
              translate(
                'components.toastFallbacks.fileDuplicateFailed',
                "Failed to duplicate '{{name}}'.",
                { name }
              )
            )
          )
          return
        }

        // Refresh failures must not report an already-successful copy as failed.
        try {
          await refreshDir(dir)
        } catch {}
      }
      void run()
    },
    [activeWorktreeId, worktreePath, refreshDir]
  )
}
