import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import type { TreeNode } from '../tree/file-explorer-types'
import {
  getFileExplorerVisualRowPath,
  type FileExplorerRowProjection
} from '../tree/file-explorer-row-projection'
import type { LocalPathOpenOwner } from '@/lib/files/os-open/local-path-open-guard'
import {
  createEmptyFileExplorerSelection,
  createSingleFileExplorerSelection,
  formatFileExplorerPathsForClipboard,
  getFileExplorerSelectionMode,
  isFileExplorerSecondaryClick,
  updateFileExplorerSelection,
  updateFileExplorerSelectionPaths,
  type FileExplorerSelectionMode
} from './file-explorer-selection'

type UseFileExplorerSelectionResult = {
  selectedPath: string | null
  selectedPaths: Set<string>
  comparisonPair: readonly [TreeNode, TreeNode] | null
  setSingleSelectedPath: React.Dispatch<React.SetStateAction<string | null>>
  setSelectedPaths: (paths: Set<string>) => void
  resetSelection: () => void
  selectRowWithModifiers: (
    node: TreeNode,
    event: React.MouseEvent<HTMLButtonElement>,
    onReplaceClick: (node: TreeNode) => void
  ) => void
  moveSelection: (targetPath: string, mode: FileExplorerSelectionMode) => void
  preserveSelectionForContextMenu: (node: TreeNode) => void
  copyPathsForNode: (node: TreeNode, pathKind: 'absolute' | 'relative') => void
}

export function useFileExplorerSelection(
  rowProjection: FileExplorerRowProjection,
  isMac: boolean,
  pathOwner: LocalPathOpenOwner
): UseFileExplorerSelectionResult {
  const [selectionState, setSelectionState] = useState(createEmptyFileExplorerSelection)
  const selectionStateRef = useRef(selectionState)
  const rowProjectionRef = useRef(rowProjection)
  const pathOwnerRef = useRef(pathOwner)
  selectionStateRef.current = selectionState
  rowProjectionRef.current = rowProjection
  useLayoutEffect(() => {
    pathOwnerRef.current = pathOwner
  }, [pathOwner])

  const setSingleSelectedPath = useCallback((value: React.SetStateAction<string | null>) => {
    setSelectionState((prev) => {
      if (typeof value === 'function') {
        // Apply legacy single-path cleanup across the full selection to prune stale multi-selections.
        return updateFileExplorerSelectionPaths(prev, value)
      }
      const nextPath = value
      return createSingleFileExplorerSelection(nextPath)
    })
  }, [])

  const resetSelection = useCallback(() => {
    setSelectionState(createEmptyFileExplorerSelection())
  }, [])

  const setSelectedPaths = useCallback((paths: Set<string>) => {
    setSelectionState((prev) => {
      const nextActive = paths.has(prev.activePath ?? '')
        ? prev.activePath
        : paths.size > 0
          ? [...paths][0]
          : null
      return { activePath: nextActive, anchorPath: nextActive, selectedPaths: paths }
    })
  }, [])

  const moveSelection = useCallback((targetPath: string, mode: FileExplorerSelectionMode) => {
    const rows = rowProjectionRef.current
    const orderedPaths = mode === 'replace' ? [] : rows.getOrderedPaths()
    setSelectionState((prev) =>
      updateFileExplorerSelection(prev, orderedPaths, targetPath, mode, (path) =>
        getFileExplorerVisualRowPath(rows, path)
      )
    )
  }, [])

  const selectRowWithModifiers = useCallback(
    (
      node: TreeNode,
      event: React.MouseEvent<HTMLButtonElement>,
      onReplaceClick: (node: TreeNode) => void
    ) => {
      if (isFileExplorerSecondaryClick(event, isMac)) {
        return
      }
      const selectionMode = getFileExplorerSelectionMode(
        {
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey
        },
        isMac
      )

      if (selectionMode === 'replace') {
        onReplaceClick(node)
        return
      }

      // Build order only for modifier selection; frequent large-repo refreshes do not need it.
      const rows = rowProjectionRef.current
      const orderedPaths = rows.getOrderedPaths()
      setSelectionState((prev) =>
        updateFileExplorerSelection(prev, orderedPaths, node.path, selectionMode, (path) =>
          getFileExplorerVisualRowPath(rows, path)
        )
      )
    },
    [isMac]
  )

  const preserveSelectionForContextMenu = useCallback((node: TreeNode) => {
    // Preserve right-clicked multi-selections; outside targets become a single-item selection.
    setSelectionState((prev) =>
      prev.selectedPaths.has(node.path) ? prev : createSingleFileExplorerSelection(node.path)
    )
  }, [])

  const copyPathsForNode = useCallback((node: TreeNode, pathKind: 'absolute' | 'relative') => {
    const { selectedPaths } = selectionStateRef.current
    const selectedNodes = selectedPaths.has(node.path)
      ? rowProjectionRef.current.getRowsByPaths(selectedPaths)
      : []
    const actionNodes = selectedNodes.length > 0 ? selectedNodes : [node]
    void window.api.ui.writeClipboardText(
      formatFileExplorerPathsForClipboard(actionNodes, pathKind, pathOwnerRef.current)
    )
  }, [])

  const { selectedPaths } = selectionState
  const comparisonPair = useMemo((): UseFileExplorerSelectionResult['comparisonPair'] => {
    if (selectedPaths.size !== 2) {
      return null
    }
    const [left, right] = rowProjection.getRowsByPaths(selectedPaths)
    return left && right && !left.isDirectory && !right.isDirectory ? [left, right] : null
  }, [rowProjection, selectedPaths])

  return {
    comparisonPair,
    selectedPath: selectionState.activePath,
    selectedPaths: selectionState.selectedPaths,
    setSingleSelectedPath,
    setSelectedPaths,
    resetSelection,
    selectRowWithModifiers,
    moveSelection,
    preserveSelectionForContextMenu,
    copyPathsForNode
  }
}
