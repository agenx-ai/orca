import React from 'react'
import type { Virtualizer } from '@tanstack/react-virtual'
import { ChevronRight } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { FolderIcon } from '@/components/icons/FileTypeIcon'
import { cn } from '@/lib/class-names'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { useFileExplorerRowDrag } from '../mutations/useFileExplorerRowDrag'
import { registerFileExplorerStickyRename } from '../selection/file-explorer-key-commands'
import { fileExplorerIndent } from '../tree/file-explorer-indent'
import type { FileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import { getFileExplorerRowLabel } from '../tree/file-explorer-compact-rows'
import { FileExplorerRowContextMenu } from './file-explorer-row-context-menu'
import { getFileExplorerStickyRowIndexes } from './file-explorer-sticky-rows'

// The tree viewport's py-2: virtual rows start this far into the scrolled content.
const ROWS_TOP_PADDING = 8

/** The row drop handlers, so a drop on a pinned folder lands in that folder like on its own row. */
export type FileExplorerStickyRowDrop = {
  dropTargetDir: string | null
  nativeDropTargetDir: string | null
  onMoveDrop: (sourcePath: string, destDir: string) => void
  onDragTargetChange: (dir: string | null) => void
  onDragExpandDir: (dirPath: string) => void
  onNativeDragTargetChange: (dir: string | null) => void
  onNativeDragExpandDir: (dirPath: string) => void
}

/** Row context menu handlers reused by pinned folders so right-click targets that folder, not the root. */
export type FileExplorerStickyRowMenu = {
  deleteShortcutLabel: string
  connectionId?: string | null
  runtimeDownloadContext?: RuntimeFileOperationArgs | null
  canCollapseFolderSubtree: boolean
  canPaste: boolean
  selectedPaths: Set<string>
  visibleSelectionCount: number
  onContextMenuSelect: (node: TreeNode) => void
  onViewFile: (node: TreeNode) => void
  onCopyPaths: (node: TreeNode, pathKind: 'absolute' | 'relative') => void
  onCut: (node: TreeNode) => void
  onCopy: (node: TreeNode) => void
  onPaste: (node: TreeNode) => void
  onStartNew: (type: 'file' | 'folder', parentPath: string, depth: number) => void
  onStartRename: (node: TreeNode) => void
  onDuplicate: (node: TreeNode) => void
  onAddFolderAsProject: (node: TreeNode) => void
  canAddFolderAsProject: (node: TreeNode) => boolean
  onOpenInTerminal: (node: TreeNode) => void
  onRequestDelete: (node: TreeNode) => void
  onCollapseFolderSubtree: (node: TreeNode) => void
  onFindInFolder: (node: TreeNode) => void
}

function FileExplorerStickyRow({
  node,
  height,
  displayDepthOffset,
  drop,
  menu,
  onClick,
  onScrollToRow
}: {
  node: TreeNode
  height: number
  displayDepthOffset: number
  drop: FileExplorerStickyRowDrop
  menu: FileExplorerStickyRowMenu
  onClick: () => void
  onScrollToRow: () => void
}): React.JSX.Element {
  const { setRowDragNode, handleDragOver, handleDragEnter, handleDragLeave, handleDrop } =
    useFileExplorerRowDrag({
      rowDropDir: node.path,
      isDirectory: true,
      nodePath: node.path,
      // Pinned folders are open already.
      isExpanded: true,
      onDragTargetChange: drop.onDragTargetChange,
      onDragExpandDir: drop.onDragExpandDir,
      onNativeDragTargetChange: drop.onNativeDragTargetChange,
      onNativeDragExpandDir: drop.onNativeDragExpandDir,
      onMoveDrop: drop.onMoveDrop
    })
  const buttonRef = React.useRef<HTMLButtonElement | null>(null)
  const setRowNode = React.useCallback(
    (button: HTMLButtonElement | null) => {
      buttonRef.current = button
      setRowDragNode(button)
    },
    [setRowDragNode]
  )
  const startRename = (target: TreeNode): void => {
    onScrollToRow()
    menu.onStartRename(target)
  }
  React.useLayoutEffect(() => {
    const button = buttonRef.current
    if (button && !node.outsideProject) {
      return registerFileExplorerStickyRename(button, () => startRename(node))
    }
    return undefined
  })
  const isDropTarget = drop.dropTargetDir === node.path || drop.nativeDropTargetDir === node.path
  const rowPaths = node.compactSegments?.map((segment) => segment.path) ?? [node.path]
  const selectionSize = rowPaths.some((path) => menu.selectedPaths.has(path))
    ? menu.visibleSelectionCount
    : 1
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (!open) {
          return
        }
        window.dispatchEvent(new Event(CLOSE_ALL_CONTEXT_MENUS_EVENT))
        menu.onContextMenuSelect(node)
      }}
    >
      <ContextMenuTrigger asChild>
        <button
          ref={setRowNode}
          type="button"
          data-file-explorer-row=""
          // The OS-drop owner reads the target folder here at drop time.
          data-file-explorer-drop-dir={node.path}
          className={cn(
            'flex w-full items-center gap-1 rounded-sm px-2 text-left text-xs hover:bg-accent hover:text-foreground',
            isDropTarget && 'bg-border'
          )}
          style={{
            height: `${height}px`,
            paddingLeft: fileExplorerIndent(node.depth - displayDepthOffset)
          }}
          onClick={onClick}
          onDragOver={handleDragOver}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <ChevronRight className="size-3 shrink-0 rotate-90 text-muted-foreground" />
          <FolderIcon
            folderPath={node.name}
            open
            className="size-3 shrink-0 text-muted-foreground"
          />
          <span className="truncate">{getFileExplorerRowLabel(node)}</span>
        </button>
      </ContextMenuTrigger>
      <FileExplorerRowContextMenu
        node={node}
        isExpanded
        deleteShortcutLabel={menu.deleteShortcutLabel}
        connectionId={menu.connectionId}
        runtimeDownloadContext={menu.runtimeDownloadContext}
        canOpenInOrcaBrowser={false}
        canCollapseFolderSubtree={menu.canCollapseFolderSubtree}
        targetDir={node.path}
        targetDepth={node.depth + 1}
        selectionSize={selectionSize}
        onViewFile={() => menu.onViewFile(node)}
        onCopyPaths={(pathKind) => menu.onCopyPaths(node, pathKind)}
        onCut={() => menu.onCut(node)}
        onCopy={() => menu.onCopy(node)}
        onPaste={() => menu.onPaste(node)}
        canPaste={menu.canPaste}
        onStartNew={menu.onStartNew}
        onStartRename={startRename}
        onDuplicate={menu.onDuplicate}
        onAddFolderAsProject={() => menu.onAddFolderAsProject(node)}
        canAddAsProject={menu.canAddFolderAsProject(node)}
        onOpenInTerminal={() => menu.onOpenInTerminal(node)}
        onRequestDelete={() => menu.onRequestDelete(node)}
        onCollapseFolderSubtree={() => menu.onCollapseFolderSubtree(node)}
        onFindInFolder={() => menu.onFindInFolder(node)}
      />
    </ContextMenu>
  )
}

export type FileExplorerStickyRowsVirtualizer = Pick<
  Virtualizer<HTMLDivElement, Element>,
  'measurementsCache' | 'scrollOffset' | 'getVirtualItemForOffset' | 'scrollToOffset'
>

/** Pins the scrolled-past ancestor folders of the top row; clicking one scrolls back to it and selects it. */
export function FileExplorerStickyRows({
  virtualizer,
  rowProjection,
  inlineInputIndex,
  displayDepthOffset,
  drop,
  menu,
  onSelect
}: {
  virtualizer: FileExplorerStickyRowsVirtualizer
  rowProjection: FileExplorerRowProjection
  inlineInputIndex: number
  displayDepthOffset: number
  drop: FileExplorerStickyRowDrop
  menu: FileExplorerStickyRowMenu
  onSelect: (node: TreeNode) => void
}): React.JSX.Element | null {
  const toVirtualIndex = (rowIndex: number): number =>
    inlineInputIndex >= 0 && rowIndex >= inlineInputIndex ? rowIndex + 1 : rowIndex
  const rowHeight = virtualizer.measurementsCache[0]?.size ?? 0
  const indexes = getFileExplorerStickyRowIndexes({
    scrollOffset: (virtualizer.scrollOffset ?? 0) - ROWS_TOP_PADDING,
    rowHeight,
    rowIndexAtOffset: (offset) => {
      const item = virtualizer.getVirtualItemForOffset(offset)
      if (!item || item.index === inlineInputIndex) {
        return null
      }
      return inlineInputIndex >= 0 && item.index > inlineInputIndex ? item.index - 1 : item.index
    },
    rowStart: (rowIndex) => virtualizer.measurementsCache[toVirtualIndex(rowIndex)]?.start ?? 0,
    getParentIndex: rowProjection.getParentIndex
  })
  if (indexes.length === 0) {
    return null
  }
  return (
    <div className="sticky top-0 z-10 h-0">
      <div className="absolute inset-x-0 top-0 bg-sidebar shadow-sm">
        {indexes.map((rowIndex, slot) => {
          const node = rowProjection.getRowAtIndex(rowIndex)
          if (!node) {
            return null
          }
          const scrollToRow = (): void => {
            const start = virtualizer.measurementsCache[toVirtualIndex(rowIndex)]?.start ?? 0
            // Land the folder's own row in this slot, under the ancestors still pinned above it.
            virtualizer.scrollToOffset(start + ROWS_TOP_PADDING - slot * rowHeight)
          }
          return (
            <FileExplorerStickyRow
              key={node.path}
              node={node}
              height={rowHeight}
              displayDepthOffset={displayDepthOffset}
              drop={drop}
              menu={menu}
              onScrollToRow={scrollToRow}
              onClick={() => {
                scrollToRow()
                onSelect(node)
              }}
            />
          )
        })}
      </div>
    </div>
  )
}
