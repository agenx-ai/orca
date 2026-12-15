import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import type { FileComparisonSide } from '@/store/slices/editor/types/open-file'
import { captureEditorFileOperationProvenance } from '@/lib/editor/file-operations/editor-file-operation-provenance'
import { assertEditorFileOwnerCurrent } from '@/lib/editor/file-operations/editor-file-child-owner'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { toRuntimeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'
import type { TreeNode } from '../tree/file-explorer-types'
import {
  getFileExplorerOwnerUnresolvedMessage,
  requireMatchingFileExplorerOperationRoute
} from '../navigation/file-explorer-operation-owner'
import {
  fileExplorerNodeTabRelativePath,
  probeFileExplorerSymlinkTarget
} from '../tree/file-explorer-directory-listing'

export async function compareFileExplorerNodes({
  files: [left, right],
  worktreeId,
  statPath,
  markPathAsDirectory
}: {
  files: readonly [TreeNode, TreeNode]
  worktreeId: string
  statPath: Parameters<typeof probeFileExplorerSymlinkTarget>[1]
  markPathAsDirectory: (path: string) => void
}): Promise<void> {
  const state = useAppStore.getState()
  const isSameTree = (current: typeof state): boolean =>
    current.activeWorktreeId === worktreeId &&
    current.activeWorkspaceExecutionHostId === state.activeWorkspaceExecutionHostId
  const resolveSide = async (node: TreeNode): Promise<FileComparisonSide | null> => {
    if (node.isDirectory) {
      return null
    }
    const owner = node.operationOwner
    let relativePath = fileExplorerNodeTabRelativePath(node)
    try {
      // Check the tree owner as ordinary open and its symlink stat do.
      const route = requireMatchingFileExplorerOperationRoute(worktreeId, owner)
      const runtimeEnvironmentId = runtimeTargetEnvironmentId(route.target)
      // Paired workspace records use the runtime host, even when the file lives on nested SSH.
      const hostId =
        runtimeEnvironmentId === null
          ? route.expectedExecutionHostId
          : toRuntimeExecutionHostId(runtimeEnvironmentId)
      const operationProvenance = captureEditorFileOperationProvenance(
        state,
        worktreeId,
        runtimeEnvironmentId,
        true,
        hostId
      )
      if (node.isSymlink) {
        const target = await probeFileExplorerSymlinkTarget(node.path, statPath)
        const current = useAppStore.getState()
        if (!isSameTree(current)) {
          return null
        }
        assertEditorFileOwnerCurrent(
          current,
          { worktreeId, filePath: node.path },
          operationProvenance
        )
        if (target?.isDirectory) {
          markPathAsDirectory(node.path)
          return null
        }
        if (target?.escapesWorktree) {
          relativePath = node.path
        }
      }
      return {
        filePath: node.path,
        relativePath,
        worktreeId,
        language: detectLanguage(node.name),
        runtimeEnvironmentId,
        operationProvenance
      }
    } catch {
      toast.error(`${relativePath}: ${getFileExplorerOwnerUnresolvedMessage()}`)
      return null
    }
  }
  const [leftFile, rightFile] = await Promise.all([resolveSide(left), resolveSide(right)])
  const current = useAppStore.getState()
  if (leftFile && rightFile && isSameTree(current)) {
    current.openFile(
      {
        ...rightFile,
        mode: 'diff',
        readOnly: true,
        fileComparison: { left: leftFile, right: rightFile }
      },
      { preview: false }
    )
  }
}
