import React from 'react'
import type { Virtualizer } from '@tanstack/react-virtual'
import { dirname } from '@/lib/path'
import { cn } from '@/lib/class-names'
import type { GitFileStatus } from '../../../../../../shared/git/status/git-status-types'
import { FileExplorerRow } from './FileExplorerRow'
import { InlineInputRow, type InlineInput } from '../mutations/file-explorer-inline-input-row'
import { STATUS_COLORS } from '../../../../lib/source-control/paths/git-path-decoration'
import {
  getPathDecoration,
  shouldShowIgnoredDecoration
} from '../../../../../../shared/git/status/git-path-decoration'
import type { DirCache, FileExplorerOperationOwner, TreeNode } from '../tree/file-explorer-types'
import type { FileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { getFileExplorerOperationExecutionHostId } from '../navigation/file-explorer-operation-owner'
import type { WorkspaceFileDragSource } from '@/lib/files/drop/workspace-file-drag'
import { isPathInsideOrEqual } from '../../../../../../shared/file-access/cross-platform-path'
import { getActiveIndentGuideOwner } from './file-explorer-indent-guides'
import { FileExplorerStickyRows } from './FileExplorerStickyRows'
import type { FileExplorerHoverStatLoader } from './use-file-explorer-hover-stat'

type FileExplorerVirtualRowsProps = {
  virtualizer: Virtualizer<HTMLDivElement, Element>
  inlineInputIndex: number
  rowProjection: FileExplorerRowProjection
  displayDepthOffset?: number
  inlineInput: InlineInput | null
  handleInlineSubmit: (value: string) => void
  dismissInlineInput: () => void
  folderStatusByRelativePath: Map<string, GitFileStatus | null>
  statusByRelativePath: Map<string, GitFileStatus>
  ignoredByRelativePath: Set<string>
  expanded: Set<string>
  canCollapseFolderSubtree?: boolean
  loadingDirPaths: ReadonlySet<string>
  selectedPaths: Set<string>
  /** The selection's active path; drives the highlighted indent guide. */
  activePath?: string | null
  /** Paths marked by Cut and waiting for Paste. */
  cutPaths?: ReadonlySet<string>
  activeFileId: string | null
  flashingPath: string | null
  deleteShortcutLabel: string
  connectionId?: string | null
  sourceWorkspaceId?: string | null
  /** Cached ownership for selected paths hidden by collapse or filtering. */
  dirCache?: Record<string, DirCache>
  runtimeDownloadContext?: RuntimeFileOperationArgs | null
  hoverStat?: FileExplorerHoverStatLoader
  canOpenInOrcaBrowser?: (filePath: string) => boolean
  onClick: (node: TreeNode, event: React.MouseEvent<HTMLButtonElement>) => void
  onDoubleClick: (node: TreeNode) => void
  onViewFile: (node: TreeNode) => void
  compareSelected?: () => void
  onContextMenuSelect: (node: TreeNode) => void
  onSelectPath: (path: string) => void
  onCopyPaths: (node: TreeNode, pathKind: 'absolute' | 'relative') => void
  onCut: (node: TreeNode) => void
  onCopy: (node: TreeNode) => void
  onPaste: (node: TreeNode) => void
  canPaste: boolean
  onStartNew: (type: 'file' | 'folder', parentPath: string, depth: number) => void
  onStartRename: (node: TreeNode) => void
  onDuplicate: (node: TreeNode) => void
  onAddFolderAsProject: (node: TreeNode) => void
  canAddFolderAsProject: (node: TreeNode) => boolean
  onOpenInTerminal: (node: TreeNode) => void
  onRequestDelete: (node: TreeNode) => void
  onCollapseFolderSubtree: (node: TreeNode) => void
  onFindInFolder: (node: TreeNode) => void
  onMoveDrop: (sourcePath: string, destDir: string) => void
  onDragTargetChange: (dir: string | null) => void
  onDragSourceChange: (path: string | null) => void
  onDragExpandDir: (dirPath: string) => void
  onNativeDragTargetChange: (dir: string | null) => void
  onNativeDragExpandDir: (dirPath: string) => void
  dropTargetDir: string | null
  dragSourcePath: string | null
  nativeDropTargetDir: string | null
}

/** Hidden selections still drag; fall back to cached host ownership when the projection omits them. */
function getDraggedPathOperationOwner(
  rowProjection: FileExplorerRowProjection,
  dirCache: Record<string, DirCache> | undefined,
  path: string
): FileExplorerOperationOwner | undefined {
  const visibleOwner = rowProjection.getRowByPath(path)?.operationOwner
  if (visibleOwner || !dirCache) {
    return visibleOwner
  }
  const parent = dirCache[dirname(path)]
  return parent?.children.find((child) => child.path === path)?.operationOwner
}

/** Mixed-host drags have no single source owner; leave it null so the drop target fails closed. */
function resolveDragSourceOwner(
  rowProjection: FileExplorerRowProjection,
  dirCache: Record<string, DirCache> | undefined,
  paths: readonly string[]
): Omit<WorkspaceFileDragSource, 'workspaceId'> | null {
  let sourceOwner: Omit<WorkspaceFileDragSource, 'workspaceId'> | null = null
  for (const path of paths) {
    const owner = getDraggedPathOperationOwner(rowProjection, dirCache, path)
    const executionHostId = getFileExplorerOperationExecutionHostId(owner)
    const runtimeEnvironmentId = owner?.kind === 'runtime' ? owner.environmentId : undefined
    if (
      !executionHostId ||
      (sourceOwner &&
        (executionHostId !== sourceOwner.executionHostId ||
          runtimeEnvironmentId !== sourceOwner.runtimeEnvironmentId))
    ) {
      return null
    }
    sourceOwner = { executionHostId, ...(runtimeEnvironmentId ? { runtimeEnvironmentId } : {}) }
  }
  return sourceOwner
}

export function FileExplorerVirtualRows(props: FileExplorerVirtualRowsProps): React.JSX.Element {
  const {
    virtualizer,
    inlineInputIndex,
    rowProjection,
    displayDepthOffset = 0,
    inlineInput,
    handleInlineSubmit,
    dismissInlineInput,
    folderStatusByRelativePath,
    statusByRelativePath,
    ignoredByRelativePath,
    expanded,
    canCollapseFolderSubtree = true,
    loadingDirPaths,
    selectedPaths,
    activePath = null,
    cutPaths,
    activeFileId,
    flashingPath,
    deleteShortcutLabel,
    connectionId,
    sourceWorkspaceId,
    dirCache,
    runtimeDownloadContext,
    hoverStat,
    canOpenInOrcaBrowser = () => false,
    onClick,
    onDoubleClick,
    onViewFile,
    compareSelected,
    onContextMenuSelect,
    onSelectPath,
    onCopyPaths,
    onCut,
    onCopy,
    onPaste,
    canPaste,
    onStartNew,
    onStartRename,
    onDuplicate,
    onAddFolderAsProject,
    canAddFolderAsProject,
    onOpenInTerminal,
    onRequestDelete,
    onCollapseFolderSubtree,
    onFindInFolder,
    onMoveDrop,
    onDragTargetChange,
    onDragSourceChange,
    onDragExpandDir,
    onNativeDragTargetChange,
    onNativeDragExpandDir,
    dropTargetDir,
    dragSourcePath,
    nativeDropTargetDir
  } = props

  const visibleSelectionCount = rowProjection.countVisiblePaths(selectedPaths)
  // Resolve only at dragstart; row virtualization renders on every scroll frame.
  const resolveSourceOwner = (paths: readonly string[]) =>
    resolveDragSourceOwner(rowProjection, dirCache, paths)
  const guideOwner = getActiveIndentGuideOwner(rowProjection, activePath, expanded)
  const guideLevel = guideOwner ? guideOwner.depth - displayDepthOffset : null

  return (
    <div
      className="group/file-explorer-rows relative w-full"
      style={{ height: `${virtualizer.getTotalSize()}px` }}
    >
      <FileExplorerStickyRows
        virtualizer={virtualizer}
        rowProjection={rowProjection}
        inlineInputIndex={inlineInputIndex}
        displayDepthOffset={displayDepthOffset}
        drop={{
          dropTargetDir,
          nativeDropTargetDir,
          onMoveDrop,
          onDragTargetChange,
          onDragExpandDir,
          onNativeDragTargetChange,
          onNativeDragExpandDir
        }}
        menu={{
          deleteShortcutLabel,
          connectionId,
          runtimeDownloadContext,
          canCollapseFolderSubtree,
          canPaste,
          selectedPaths,
          visibleSelectionCount,
          onContextMenuSelect,
          onViewFile,
          onCopyPaths,
          onCut,
          onCopy,
          onPaste,
          onStartNew,
          onStartRename,
          onDuplicate,
          onAddFolderAsProject,
          canAddFolderAsProject,
          onOpenInTerminal,
          onRequestDelete,
          onCollapseFolderSubtree,
          onFindInFolder
        }}
        onSelect={(node) => onSelectPath(node.path)}
      />
      {virtualizer.getVirtualItems().map((vItem) => {
        const isInlineRow = inlineInputIndex >= 0 && vItem.index === inlineInputIndex
        const rowIndex =
          !isInlineRow && inlineInputIndex >= 0 && vItem.index > inlineInputIndex
            ? vItem.index - 1
            : vItem.index
        const node = isInlineRow ? null : rowProjection.getRowAtIndex(rowIndex)
        if (!isInlineRow && !node) {
          return null
        }

        const rowPaths = node
          ? (node.compactSegments?.map((segment) => segment.path) ?? [node.path])
          : []
        const renamePath = inlineInput?.type === 'rename' ? inlineInput.existingPath : undefined
        const showInline =
          isInlineRow || (renamePath !== undefined && rowPaths.includes(renamePath))
        const inlineDepth = isInlineRow ? inlineInput!.depth : (node?.depth ?? 0)

        if (showInline) {
          return (
            <div
              key={vItem.key}
              data-index={vItem.index}
              ref={virtualizer.measureElement}
              className="absolute left-0 right-0"
              style={{ transform: `translateY(${vItem.start}px)` }}
            >
              <InlineInputRow
                depth={inlineDepth - displayDepthOffset}
                inlineInput={inlineInput!}
                onSubmit={handleInlineSubmit}
                onCancel={dismissInlineInput}
              />
            </div>
          )
        }

        const n = node!
        // Paths are already normalized at construction; avoid two redundant regexes per row render.
        const normalizedRelativePath = n.relativePath
        const nodeStatus = n.isDirectory
          ? getPathDecoration(folderStatusByRelativePath, normalizedRelativePath)
          : getPathDecoration(statusByRelativePath, normalizedRelativePath)
        const isIgnored = shouldShowIgnoredDecoration(
          nodeStatus,
          ignoredByRelativePath,
          normalizedRelativePath
        )

        const rowParentDir = n.isDirectory ? n.path : dirname(n.path)
        const sourceParentDir = dragSourcePath ? dirname(dragSourcePath) : null
        const isRowDropDir = (dir: string): boolean =>
          dir === rowParentDir || (n.isDirectory && rowPaths.includes(dir))
        const isInDropTarget =
          (dropTargetDir != null &&
            isRowDropDir(dropTargetDir) &&
            dropTargetDir !== sourceParentDir) ||
          (nativeDropTargetDir != null && isRowDropDir(nativeDropTargetDir))
        const selectedRowPath = rowPaths.find((path) => selectedPaths.has(path))
        return (
          <div
            key={vItem.key}
            data-index={vItem.index}
            ref={virtualizer.measureElement}
            className={cn('absolute left-0 right-0', isInDropTarget && 'bg-border')}
            style={{ transform: `translateY(${vItem.start}px)` }}
          >
            <FileExplorerRow
              displayDepthOffset={displayDepthOffset}
              node={n}
              isExpanded={expanded.has(n.path)}
              isLoading={n.isDirectory && loadingDirPaths.has(n.path)}
              loadError={n.isDirectory ? (dirCache?.[n.path]?.error ?? null) : null}
              isSelected={selectedRowPath !== undefined || activeFileId === n.path}
              selectedSegmentPath={n.compactSegments ? selectedRowPath : null}
              indentGuideActiveLevel={
                guideOwner && guideOwner !== n && isPathInsideOrEqual(guideOwner.path, n.path)
                  ? guideLevel
                  : null
              }
              isCut={cutPaths !== undefined && rowPaths.some((path) => cutPaths.has(path))}
              selectedPaths={selectedPaths}
              isFlashing={flashingPath !== null && rowPaths.includes(flashingPath)}
              nodeStatus={nodeStatus}
              statusColor={nodeStatus ? STATUS_COLORS[nodeStatus] : null}
              isIgnored={isIgnored}
              deleteShortcutLabel={deleteShortcutLabel}
              connectionId={connectionId}
              sourceWorkspaceId={sourceWorkspaceId}
              resolveDragSourceOwner={resolveSourceOwner}
              runtimeDownloadContext={runtimeDownloadContext}
              hoverStat={hoverStat}
              canOpenInOrcaBrowser={canOpenInOrcaBrowser(n.path)}
              canCollapseFolderSubtree={canCollapseFolderSubtree}
              targetDir={n.isDirectory ? n.path : dirname(n.path)}
              targetDepth={n.isDirectory ? n.depth + 1 : n.depth}
              selectionSize={selectedRowPath !== undefined ? visibleSelectionCount : 1}
              onClick={(event) => onClick(n, event)}
              onDoubleClick={() => onDoubleClick(n)}
              onViewFile={() => onViewFile(n)}
              onCompareSelected={selectedPaths.has(n.path) ? compareSelected : undefined}
              onContextMenuSelect={(target) => onContextMenuSelect(target ?? n)}
              onSelectSegment={(segment) => onSelectPath(segment.path)}
              onCopyPaths={(pathKind, target) => onCopyPaths(target ?? n, pathKind)}
              onCut={(target) => onCut(target ?? n)}
              onCopy={(target) => onCopy(target ?? n)}
              onPaste={(target) => onPaste(target ?? n)}
              canPaste={canPaste}
              onStartNew={onStartNew}
              onStartRename={onStartRename}
              onDuplicate={onDuplicate}
              onAddFolderAsProject={(target) => onAddFolderAsProject(target ?? n)}
              canAddAsProject={canAddFolderAsProject}
              onOpenInTerminal={(target) => onOpenInTerminal(target ?? n)}
              onRequestDelete={(target) => onRequestDelete(target ?? n)}
              onCollapseFolderSubtree={(target) => onCollapseFolderSubtree(target ?? n)}
              onFindInFolder={(target) => onFindInFolder(target ?? n)}
              onMoveDrop={onMoveDrop}
              onDragTargetChange={onDragTargetChange}
              onDragSourceChange={onDragSourceChange}
              onDragExpandDir={onDragExpandDir}
              onNativeDragTargetChange={onNativeDragTargetChange}
              onNativeDragExpandDir={onNativeDragExpandDir}
            />
          </div>
        )
      })}
    </div>
  )
}
