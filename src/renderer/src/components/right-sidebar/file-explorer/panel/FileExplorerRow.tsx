import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import React, { useRef, useState } from 'react'
import { ChevronRight, CircleAlert, Link, Loader2 } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { cn } from '@/lib/class-names'
import { FileTypeIcon, FolderIcon } from '@/components/icons/FileTypeIcon'
import {
  writeWorkspaceFileDragPaths,
  writeWorkspaceFileDragSourceIfResolved,
  type WorkspaceFileDragSource
} from '@/lib/files/drop/workspace-file-drag'
import type { GitFileStatus } from '../../../../../../shared/git/status/git-status-types'
import { fileExplorerIndent } from '../tree/file-explorer-indent'
import type { TreeNode } from '../tree/file-explorer-types'
import { useFileExplorerRowDrag } from '../mutations/useFileExplorerRowDrag'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { createMultiSelectDragGhost } from '../mutations/file-explorer-multi-drag-image'
import { isFileExplorerSecondaryClick } from '../selection/file-explorer-selection'
import { FileExplorerRowContextMenu } from './file-explorer-row-context-menu'
import { FileExplorerIndentGuides, FileExplorerRowName } from './FileExplorerRowName'
import { FileExplorerRowTooltip } from './FileExplorerRowTooltip'
import type { FileExplorerHoverStatLoader } from './use-file-explorer-hover-stat'

export type FileExplorerRowProps = {
  node: TreeNode
  displayDepthOffset?: number
  isDropTarget?: boolean
  isExpanded: boolean
  isLoading: boolean
  /** Distinguish failed reads from empty folders. */
  loadError?: string | null
  isSelected: boolean
  /** The compact segment the selection points at, if any. */
  selectedSegmentPath?: string | null
  /** Display level of the always-shown indent guide (selection's parent), if in this row. */
  indentGuideActiveLevel?: number | null
  /** Marked by Cut and waiting for Paste. */
  isCut?: boolean
  isFlashing: boolean
  selectedPaths: Set<string>
  nodeStatus: GitFileStatus | null
  statusColor: string | null
  isIgnored: boolean
  deleteShortcutLabel: string
  connectionId?: string | null
  sourceWorkspaceId?: string | null
  /** Resolved at dragstart so the virtualized list pays nothing per render. */
  resolveDragSourceOwner?: (
    paths: readonly string[]
  ) => Omit<WorkspaceFileDragSource, 'workspaceId'> | null
  runtimeDownloadContext?: RuntimeFileOperationArgs | null
  hoverStat?: FileExplorerHoverStatLoader
  canOpenInOrcaBrowser: boolean
  canCollapseFolderSubtree: boolean
  targetDir: string
  targetDepth: number
  selectionSize: number
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  onDoubleClick: () => void
  onViewFile: () => void
  onCompareSelected?: () => void
  onContextMenuSelect: (target?: TreeNode) => void
  onSelectSegment?: (segment: TreeNode) => void
  onCopyPaths: (pathKind: 'absolute' | 'relative', target?: TreeNode) => void
  onCut: (target?: TreeNode) => void
  onCopy: (target?: TreeNode) => void
  onPaste: (target?: TreeNode) => void
  canPaste: boolean
  onStartNew: (type: 'file' | 'folder', dir: string, depth: number) => void
  onStartRename: (node: TreeNode) => void
  onDuplicate: (node: TreeNode) => void
  onAddFolderAsProject: (target?: TreeNode) => void
  canAddAsProject: (node: TreeNode) => boolean
  onOpenInTerminal: (target?: TreeNode) => void
  onRequestDelete: (target?: TreeNode) => void
  onCollapseFolderSubtree: (target?: TreeNode) => void
  onFindInFolder: (target?: TreeNode) => void
  onMoveDrop: (sourcePath: string, destDir: string) => void
  onDragTargetChange: (dir: string | null) => void
  onDragSourceChange: (path: string | null) => void
  onDragExpandDir: (dirPath: string) => void
  onNativeDragTargetChange: (dir: string | null) => void
  onNativeDragExpandDir: (dirPath: string) => void
}

/** Offsets visual indentation for a scoped tree without changing the node paths passed to file actions. */
export function FileExplorerRow({
  node,
  displayDepthOffset = 0,
  isDropTarget,
  isExpanded,
  isLoading,
  loadError = null,
  isSelected,
  selectedSegmentPath = null,
  indentGuideActiveLevel = null,
  isCut = false,
  isFlashing,
  selectedPaths,
  nodeStatus,
  statusColor,
  isIgnored,
  deleteShortcutLabel,
  connectionId,
  sourceWorkspaceId,
  resolveDragSourceOwner,
  runtimeDownloadContext,
  hoverStat,
  canOpenInOrcaBrowser,
  canCollapseFolderSubtree,
  targetDir,
  targetDepth,
  selectionSize,
  onClick,
  onDoubleClick,
  onViewFile,
  onCompareSelected,
  onContextMenuSelect,
  onSelectSegment,
  onCopyPaths,
  onCut,
  onCopy,
  onPaste,
  canPaste,
  onStartNew,
  onStartRename,
  onDuplicate,
  onAddFolderAsProject,
  canAddAsProject,
  onOpenInTerminal,
  onRequestDelete,
  onCollapseFolderSubtree,
  onFindInFolder,
  onMoveDrop,
  onDragTargetChange,
  onDragSourceChange,
  onDragExpandDir,
  onNativeDragTargetChange,
  onNativeDragExpandDir
}: FileExplorerRowProps): React.JSX.Element {
  // A right-clicked compact segment is the menu's target; the ref serves Radix's same-event open callback.
  const [menuSegment, setMenuSegment] = useState<TreeNode | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const hasOpenedMenu = useLatchedOpen(menuOpen)
  const [hoveredSegment, setHoveredSegment] = useState<TreeNode | null>(null)
  const menuSegmentRef = useRef<TreeNode | null>(null)
  const clickedSegmentRef = useRef<TreeNode | null>(null)
  // The compact segment a drag starts from is what moves, not the row's last folder.
  const pressedSegmentRef = useRef<TreeNode | null>(null)
  const menuNode = menuSegment ?? node
  const showLoadError = node.isDirectory && isExpanded && !isLoading && loadError !== null
  const rowDropDir = node.isDirectory ? node.path : targetDir
  const { setRowDragNode, handleDragOver, handleDragEnter, handleDragLeave, handleDrop } =
    useFileExplorerRowDrag({
      rowDropDir,
      isDirectory: node.isDirectory,
      nodePath: node.path,
      isExpanded,
      onDragTargetChange,
      onDragExpandDir,
      onNativeDragTargetChange,
      onNativeDragExpandDir,
      onMoveDrop
    })

  return (
    <ContextMenu
      open={menuOpen}
      onOpenChange={(open) => {
        setMenuOpen(open)
        if (!open) {
          return
        }
        window.dispatchEvent(new Event(CLOSE_ALL_CONTEXT_MENUS_EVENT))
        onContextMenuSelect(menuSegmentRef.current ?? node)
      }}
    >
      <FileExplorerRowTooltip
        node={node}
        hoveredSegment={hoveredSegment}
        hoverStat={hoverStat}
        disabled={menuOpen}
      >
        <ContextMenuTrigger asChild>
          <button
            data-file-explorer-row=""
            data-selected={isSelected ? 'true' : undefined}
            data-drop-target={isDropTarget ? 'true' : undefined}
            data-flashing={isFlashing ? 'true' : undefined}
            className={cn(
              'relative isolate flex h-[26px] w-full items-center gap-1 rounded-sm px-2 py-1 text-left text-xs transition-colors before:pointer-events-none before:absolute before:inset-x-1.5 before:inset-y-0 before:-z-10 before:rounded-sm before:content-[""] before:transition-colors',
              isCut && 'opacity-50',
              !isSelected && 'hover:before:bg-accent hover:text-foreground',
              isSelected && 'text-accent-foreground',
              isDropTarget &&
                node.isDirectory &&
                'before:outline-1 before:-outline-offset-1 before:outline-ring'
            )}
            style={{
              paddingLeft: fileExplorerIndent(node.depth - displayDepthOffset),
              paddingRight: 'calc(var(--card-gutter) + 0.5rem)'
            }}
            ref={setRowDragNode}
            // The OS-drop owner reads the target folder here at drop time.
            data-file-explorer-drop-dir={rowDropDir}
            draggable
            onMouseDownCapture={() => {
              pressedSegmentRef.current = null
            }}
            onDragStart={(event) => {
              const dragNode = pressedSegmentRef.current ?? node
              const paths =
                selectedPaths.has(dragNode.path) && selectedPaths.size > 1
                  ? [...selectedPaths]
                  : [dragNode.path]
              writeWorkspaceFileDragPaths(event.dataTransfer, paths, dragNode.path)
              const sourceOwner = resolveDragSourceOwner?.(paths)
              writeWorkspaceFileDragSourceIfResolved(
                event.dataTransfer,
                sourceWorkspaceId,
                sourceOwner?.executionHostId,
                sourceOwner?.runtimeEnvironmentId
              )
              event.dataTransfer.effectAllowed = 'copyMove'
              onDragSourceChange(dragNode.path)

              if (paths.length > 1) {
                const btn = event.currentTarget
                const rowW = btn.getBoundingClientRect().width
                const ghost = createMultiSelectDragGhost(paths, rowW)

                document.body.appendChild(ghost)
                event.dataTransfer.setDragImage(ghost, 12, 12)
                setTimeout(() => document.body.removeChild(ghost), 0)
              }
            }}
            onDragEnd={() => onDragSourceChange(null)}
            onDragOver={handleDragOver}
            onDragEnter={handleDragEnter}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={(e) => {
              const segment = clickedSegmentRef.current
              clickedSegmentRef.current = null
              if (menuOpen || isFileExplorerSecondaryClick(e)) {
                return
              }
              onClick(e)
              // A plain click on a compact segment selects that folder; the row still toggles as one.
              if (segment && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                onSelectSegment?.(segment)
              }
            }}
            onContextMenuCapture={() => {
              menuSegmentRef.current = null
              setMenuSegment(null)
            }}
            onDoubleClick={(event) => {
              if (!menuOpen && !isFileExplorerSecondaryClick(event)) {
                onDoubleClick()
              }
            }}
          >
            <FileExplorerIndentGuides
              levels={node.depth - displayDepthOffset}
              activeLevel={indentGuideActiveLevel}
            />
            {node.isDirectory ? (
              <>
                <ChevronRight
                  className={cn(
                    'size-3 shrink-0 text-muted-foreground transition-transform',
                    isExpanded && 'rotate-90'
                  )}
                />
                {isLoading ? (
                  <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />
                ) : showLoadError ? (
                  <CircleAlert className="size-3 shrink-0 text-destructive" />
                ) : (
                  <FolderIcon
                    folderPath={node.name}
                    open={isExpanded}
                    className="size-3 shrink-0 text-muted-foreground"
                  />
                )}
              </>
            ) : (
              <>
                <span className="size-3 shrink-0" />
                {node.isSymlink ? (
                  <Link className="size-3 shrink-0 text-muted-foreground" />
                ) : (
                  React.createElement(FileTypeIcon, {
                    filePath: node.relativePath || node.name,
                    className: 'size-3 shrink-0 text-muted-foreground'
                  })
                )}
              </>
            )}
            <FileExplorerRowName
              node={node}
              isSelected={isSelected}
              selectedSegmentPath={selectedSegmentPath}
              nodeStatus={nodeStatus}
              statusColor={statusColor}
              isIgnored={isIgnored}
              loadError={showLoadError ? loadError : null}
              onSegmentClick={(segment) => {
                clickedSegmentRef.current = segment
              }}
              onSegmentPress={(segment) => {
                pressedSegmentRef.current = segment
              }}
              onSegmentContextMenu={(segment) => {
                menuSegmentRef.current = segment
                setMenuSegment(segment)
              }}
              onSegmentHover={setHoveredSegment}
            />
          </button>
        </ContextMenuTrigger>
      </FileExplorerRowTooltip>
      {hasOpenedMenu ? (
        <FileExplorerRowContextMenu
          node={menuNode}
          isExpanded={isExpanded}
          deleteShortcutLabel={deleteShortcutLabel}
          connectionId={connectionId}
          runtimeDownloadContext={runtimeDownloadContext}
          canOpenInOrcaBrowser={canOpenInOrcaBrowser}
          canCollapseFolderSubtree={canCollapseFolderSubtree}
          targetDir={menuSegment ? menuSegment.path : targetDir}
          // A segment's own depth is its listed one; its children show one level under the row.
          targetDepth={menuSegment ? node.depth + 1 : targetDepth}
          selectionSize={selectionSize}
          onCompareSelected={onCompareSelected}
          onViewFile={onViewFile}
          onCopyPaths={(pathKind) => onCopyPaths(pathKind, menuNode)}
          onCut={() => onCut(menuNode)}
          onCopy={() => onCopy(menuNode)}
          onPaste={() => onPaste(menuNode)}
          canPaste={canPaste}
          onStartNew={onStartNew}
          onStartRename={onStartRename}
          onDuplicate={onDuplicate}
          onAddFolderAsProject={() => onAddFolderAsProject(menuNode)}
          canAddAsProject={canAddAsProject(menuNode)}
          onOpenInTerminal={() => onOpenInTerminal(menuNode)}
          onRequestDelete={() => onRequestDelete(menuNode)}
          onCollapseFolderSubtree={() => onCollapseFolderSubtree(menuNode)}
          onFindInFolder={() => onFindInFolder(menuNode)}
        />
      ) : null}
    </ContextMenu>
  )
}
