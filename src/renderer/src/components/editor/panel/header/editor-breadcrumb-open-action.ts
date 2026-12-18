import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import { statUserOpenedPath } from '@/lib/files/access/user-opened-local-path'
import { useAppStore } from '@/store/index'
import { editorViewPlacement } from '@/store/slices/editor/tabs/editor-view-placement'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { openFileExplorerTreeNode } from '../../../right-sidebar/file-explorer/mutations/useFileExplorerHandlers'
import {
  getFileExplorerOperationOwner,
  getFileExplorerOperationRoute
} from '../../../right-sidebar/file-explorer/navigation/file-explorer-operation-owner'
import type { TreeNode } from '../../../right-sidebar/file-explorer/tree/file-explorer-types'
import { openQuickOpenFile } from '../../../file-actions/quick-open/quick-open-file-navigation'

const getAppStoreState = () => useAppStore.getState()

export async function statBreadcrumbSymlinkTarget(
  ownerWorktreeId: string,
  worktreePath: string,
  nodePath: string,
  executionHostId?: ExecutionHostId,
  outsideProject = false
): Promise<{ isDirectory: boolean; escapesWorktree?: boolean } | null> {
  try {
    const owner = getFileExplorerOperationOwner(ownerWorktreeId, executionHostId)
    const route = getFileExplorerOperationRoute(owner)
    if (!route) {
      return null
    }
    return await statUserOpenedPath(
      {
        target: route.target,
        worktreeId: ownerWorktreeId,
        worktreePath,
        connectionId: route.connectionId
      },
      nodePath,
      { allowOutsideWorkspace: outsideProject }
    )
  } catch {
    // Let the editor report unresolved target errors instead of dead-ending the click.
    return null
  }
}

export function openBreadcrumbFileInCurrentGroup(args: {
  activeFile: OpenFile
  viewStateId?: string
  ownerWorktreeId: string
  executionHostId?: ExecutionHostId
  node: TreeNode
  escapesWorktree: boolean
}): boolean {
  const { activeFile, viewStateId, ownerWorktreeId, executionHostId, node, escapesWorktree } = args
  const state = getAppStoreState()
  const placement = editorViewPlacement(state, activeFile, viewStateId)
  return openFileExplorerTreeNode({
    node,
    worktreeId: ownerWorktreeId,
    escapesWorktree,
    executionHostId,
    openFile: state.openFile,
    openOptions: placement
  })
}

/** Opens an outside-project file through the direct-path flow, in the group the breadcrumb was opened from. */
export async function openOutsideProjectBreadcrumbFile(args: {
  activeFile: OpenFile
  viewStateId?: string
  ownerWorktreeId: string
  worktreePath: string
  node: TreeNode
  /** Fails the pending open once a newer click or a closed dropdown supersedes it. */
  assertInteractionCurrent?: () => void
}): Promise<void> {
  const state = getAppStoreState()
  const placement = editorViewPlacement(state, args.activeFile, args.viewStateId)
  await openQuickOpenFile(
    args.node.path,
    args.ownerWorktreeId,
    args.worktreePath,
    { pathQuery: args.node.path },
    undefined,
    args.assertInteractionCurrent,
    { openOptions: { ...placement, preview: true, focusEditor: true } }
  )
}

export function showSymlinkOpenErrorToast(t: Translate): void {
  toast.error(
    t(
      'auto.components.right.sidebar.useFileExplorerHandlers.32cd9fd991',
      'Cannot open symlink target'
    )
  )
}
