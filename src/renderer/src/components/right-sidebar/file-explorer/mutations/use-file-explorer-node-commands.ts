import type React from 'react'
import type { RefObject } from 'react'
import { useCallback, useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { createNewTerminalTab } from '@/components/terminal/tab-lifecycle/terminal-tab-create'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import {
  buildAddProjectFromFolderModalData,
  canShowAddAsProjectAction
} from '../navigation/file-explorer-add-project-action'
import type { FileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { FileExplorerSelectionMode } from '../selection/file-explorer-selection'
import { folderRelativePathToIncludeGlob } from '../content-search/file-search-include-pattern'
import type { InlineInput } from './file-explorer-inline-input-row'
import type { TreeNode } from '../tree/file-explorer-types'
import { useFileDuplicate } from './useFileDuplicate'
import { useFileExplorerKeys } from '../selection/useFileExplorerKeys'
import { useFileExplorerAppMenuClipboard } from '../selection/use-file-explorer-app-menu-clipboard'
import type { LocalPathOpenOwner } from '@/lib/files/os-open/local-path-open-guard'
import {
  useFileExplorerClipboardCommands,
  type FileExplorerClipboardCommands
} from './use-file-explorer-clipboard-commands'

type UseFileExplorerNodeCommandsParams = {
  activeWorktreeId: string | null
  worktreePath: string | null
  activeRepo: Repo | null
  /** The explorer shell, and the tree viewport where type navigation and app-menu Copy/Paste answer. */
  refs: { shell: RefObject<HTMLDivElement | null>; tree: RefObject<HTMLDivElement | null> }
  rowProjection: FileExplorerRowProjection
  rowExpandedPaths: Set<string>
  selectedPaths: Set<string>
  selectedNode: TreeNode | null
  selectRowWithModifiers: (
    node: TreeNode,
    event: React.MouseEvent<HTMLButtonElement>,
    onReplaceClick: (node: TreeNode) => void
  ) => void
  moveSelection: (targetPath: string, mode: FileExplorerSelectionMode) => void
  inlineInput: InlineInput | null
  startRename: (node: TreeNode) => void
  requestDelete: (node: TreeNode) => void
  requestDeleteAll: (nodes: TreeNode[]) => void
  refreshDir: (dirPath: string) => Promise<void>
  handleClick: (node: TreeNode) => void
  toggleDir: (worktreeId: string, dirPath: string) => void
  scrollToIndex: (index: number) => void
  pathOwner: LocalPathOpenOwner
  /** Paste's default target and the move that Cut + Paste reuses from drag and drop. */
  paste: Pick<
    Parameters<typeof useFileExplorerClipboardCommands>[0],
    'displayRootPath' | 'moveDrop'
  >
}

type UseFileExplorerNodeCommandsResult = {
  handleStartRename: (node: TreeNode) => void
  handleContextMenuDelete: (node: TreeNode) => void
  handleDuplicate: (node: TreeNode) => void
  handleRowClick: (node: TreeNode, event: React.MouseEvent<HTMLButtonElement>) => void
  handleCollapseFolderSubtree: (node: TreeNode) => void
  handleFindInFolder: (node: TreeNode) => void
  handleAddFolderAsProject: (node: TreeNode) => void
  handleOpenInTerminal: (node: TreeNode) => void
  clipboard: FileExplorerClipboardCommands
}

export function useFileExplorerNodeCommands({
  activeWorktreeId,
  worktreePath,
  activeRepo,
  refs,
  rowProjection,
  rowExpandedPaths,
  selectedPaths,
  selectedNode,
  selectRowWithModifiers,
  moveSelection,
  inlineInput,
  startRename,
  requestDelete,
  requestDeleteAll,
  refreshDir,
  handleClick,
  toggleDir,
  scrollToIndex,
  pathOwner,
  paste
}: UseFileExplorerNodeCommandsParams): UseFileExplorerNodeCommandsResult {
  const collapseDirSubtree = useAppStore((s) => s.collapseDirSubtree)
  const openModal = useAppStore((s) => s.openModal)
  const showRightSidebarSearch = useAppStore((s) => s.showRightSidebarSearch)

  const clipboard = useFileExplorerClipboardCommands({
    ...paste,
    activeWorktreeId,
    worktreePath,
    connectionId: activeRepo?.connectionId ?? null,
    rowProjection,
    selectedPaths,
    expanded: rowExpandedPaths,
    refreshDir
  })
  const selectedNodes = useMemo(
    () => rowProjection.getRowsByPaths(selectedPaths),
    [rowProjection, selectedPaths]
  )

  // Share click activation with keyboard navigation, including symlink handling.
  const activateNode = useCallback(
    (node: TreeNode) => {
      void handleClick(node)
    },
    [handleClick]
  )
  useFileExplorerKeys({
    containerRef: refs.shell,
    treeRef: refs.tree,
    rowProjection,
    expandedPaths: rowExpandedPaths,
    canToggleDirectories: true,
    inlineInput,
    selectedPaths,
    selectedNode,
    activateNode,
    moveSelection,
    toggleDir,
    startRename,
    requestDelete,
    requestDeleteAll,
    scrollToIndex,
    activeWorktreeId,
    pathOwner,
    clipboard
  })
  useFileExplorerAppMenuClipboard({
    treeRef: refs.tree,
    rowProjection,
    selectedNode,
    inlineInput,
    clipboard
  })

  // Delete the multi-selection only when the context-menu target belongs to it.
  const handleContextMenuDelete = useCallback(
    (node: TreeNode) => {
      if (selectedPaths.has(node.path) && selectedNodes.length > 1) {
        requestDeleteAll(selectedNodes)
      } else {
        requestDelete(node)
      }
    },
    [selectedPaths, selectedNodes, requestDelete, requestDeleteAll]
  )

  const handleDuplicate = useFileDuplicate({ activeWorktreeId, worktreePath, refreshDir })
  const handleRowClick = useCallback(
    (node: TreeNode, event: React.MouseEvent<HTMLButtonElement>) => {
      selectRowWithModifiers(node, event, handleClick)
    },
    [handleClick, selectRowWithModifiers]
  )
  const handleCollapseFolderSubtree = useCallback(
    (node: TreeNode) => {
      if (!activeWorktreeId || !node.isDirectory) {
        return
      }
      // A compact row collapses as one, from its first folder, whichever segment was clicked.
      const segments = rowProjection.getRowByPath(node.path)?.compactSegments
      collapseDirSubtree(activeWorktreeId, segments?.[0].path ?? node.path)
    },
    [activeWorktreeId, collapseDirSubtree, rowProjection]
  )
  const handleFindInFolder = useCallback(
    (node: TreeNode) => {
      if (!activeWorktreeId || !node.isDirectory) {
        return
      }
      showRightSidebarSearch({
        includePattern: folderRelativePathToIncludeGlob(node.relativePath)
      })
    },
    [activeWorktreeId, showRightSidebarSearch]
  )

  const handleAddFolderAsProject = useCallback(
    (node: TreeNode) => {
      if (!activeRepo || !canShowAddAsProjectAction(node, activeRepo)) {
        return
      }
      openModal(
        'confirm-add-project-from-folder',
        buildAddProjectFromFolderModalData(node, activeRepo)
      )
    },
    [activeRepo, openModal]
  )
  const handleOpenInTerminal = useCallback(
    (node: TreeNode) => {
      if (!activeWorktreeId || !node.isDirectory) {
        return
      }
      createNewTerminalTab(activeWorktreeId, undefined, { startupCwd: node.path })
    },
    [activeWorktreeId]
  )

  return {
    handleStartRename: startRename,
    handleContextMenuDelete,
    handleDuplicate,
    handleRowClick,
    handleCollapseFolderSubtree,
    handleFindInFolder,
    handleAddFolderAsProject,
    handleOpenInTerminal,
    clipboard
  }
}
