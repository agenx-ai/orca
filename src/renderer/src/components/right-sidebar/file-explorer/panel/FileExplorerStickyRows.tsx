import React from 'react'
import type { Virtualizer } from '@tanstack/react-virtual'
import { ChevronRight } from 'lucide-react'
import { FolderIcon } from '@/components/icons/FileTypeIcon'
import { cn } from '@/lib/class-names'
import { useFileExplorerRowDrag } from '../mutations/useFileExplorerRowDrag'
import type { FileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import { getFileExplorerRowLabel } from '../tree/file-explorer-compact-rows'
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

function FileExplorerStickyRow({
  node,
  height,
  displayDepthOffset,
  drop,
  onClick
}: {
  node: TreeNode
  height: number
  displayDepthOffset: number
  drop: FileExplorerStickyRowDrop
  onClick: () => void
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
  const isDropTarget = drop.dropTargetDir === node.path || drop.nativeDropTargetDir === node.path
  return (
    <button
      ref={setRowDragNode}
      type="button"
      // The OS-drop owner reads the target folder here at drop time.
      data-file-explorer-drop-dir={node.path}
      className={cn(
        'flex w-full items-center gap-1 rounded-sm px-2 text-left text-xs hover:bg-accent hover:text-foreground',
        isDropTarget && 'bg-border'
      )}
      style={{
        height: `${height}px`,
        paddingLeft: `${(node.depth - displayDepthOffset) * 16 + 8}px`
      }}
      onClick={onClick}
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <ChevronRight className="size-3 shrink-0 rotate-90 text-muted-foreground" />
      <FolderIcon folderPath={node.name} open className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate">{getFileExplorerRowLabel(node)}</span>
    </button>
  )
}

/** Pins the scrolled-past ancestor folders of the top row; clicking one scrolls back to it and selects it. */
export function FileExplorerStickyRows({
  virtualizer,
  rowProjection,
  inlineInputIndex,
  displayDepthOffset,
  drop,
  onSelect
}: {
  virtualizer: Virtualizer<HTMLDivElement, Element>
  rowProjection: FileExplorerRowProjection
  inlineInputIndex: number
  displayDepthOffset: number
  drop: FileExplorerStickyRowDrop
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
          return (
            <FileExplorerStickyRow
              key={node.path}
              node={node}
              height={rowHeight}
              displayDepthOffset={displayDepthOffset}
              drop={drop}
              onClick={() => {
                const start = virtualizer.measurementsCache[toVirtualIndex(rowIndex)]?.start ?? 0
                // Land the folder's own row in this slot, under the ancestors still pinned above it.
                virtualizer.scrollToOffset(start + ROWS_TOP_PADDING - slot * rowHeight)
                onSelect(node)
              }}
            />
          )
        })}
      </div>
    </div>
  )
}
