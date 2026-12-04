import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { useAppStore } from '@/store/index'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { dirname } from '@/lib/path'
import type { DirEntry } from '../../../../../../shared/file-listing/directory-entry'
import { isPathInsideOrEqual } from '../../../../../../shared/file-access/cross-platform-path'
import type { TreeNode } from '../tree/file-explorer-types'
import type { FileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import { readFileExplorerDirectory } from '../tree/file-explorer-directory-listing'
import {
  getFileExplorerOperationOwner,
  getFileExplorerOperationOwnerFromState
} from '../navigation/file-explorer-operation-owner'
import { shouldShowCopyFileAction } from '../panel/file-explorer-row-action-visibility'
import { copyFileToOsClipboard } from '../panel/file-explorer-row-file-transfer'
import {
  getFileExplorerClipboard,
  getTopLevelFileExplorerNodes,
  keepFailedFileExplorerCutMarks,
  resolveFileExplorerPasteTargets,
  setFileExplorerClipboard,
  useFileExplorerClipboard
} from './file-explorer-clipboard'
import {
  pasteFileExplorerCopies,
  pasteFileExplorerMoves,
  reportFileExplorerPasteIntoSource
} from './file-explorer-paste'
import type { FileExplorerMoveDrop } from './useFileExplorerMoveDrop'

const NO_PATHS: ReadonlySet<string> = new Set()

export type FileExplorerClipboardCommands = {
  /** Act on the selection when `node` belongs to it (or is null), else on `node` alone. */
  cut: (node: TreeNode | null) => void
  copy: (node: TreeNode | null) => void
  /** Into `node` when it is a folder, beside it when a file, into the shown root when null. */
  paste: (node: TreeNode | null) => void
  /** Only marks from this workspace paste; other workspaces and hosts have no shared route. */
  canPaste: boolean
  cutPaths: ReadonlySet<string>
}

export function useFileExplorerClipboardCommands({
  activeWorktreeId,
  worktreePath,
  displayRootPath,
  connectionId,
  rowProjection,
  selectedPaths,
  expanded,
  refreshDir,
  moveDrop
}: {
  activeWorktreeId: string | null
  worktreePath: string | null
  displayRootPath: string | null
  connectionId: string | null
  rowProjection: FileExplorerRowProjection
  selectedPaths: Set<string>
  expanded: Set<string>
  refreshDir: (dirPath: string) => Promise<void>
  moveDrop: FileExplorerMoveDrop
}): FileExplorerClipboardCommands {
  const clipboard = useFileExplorerClipboard()
  const ownerKey = useAppStore((s) =>
    JSON.stringify(getFileExplorerOperationOwnerFromState(s, activeWorktreeId))
  )
  const setDirsExpanded = useAppStore((s) => s.setDirsExpanded)
  const confirm = useConfirmationDialog()
  const latest = useRef({ rowProjection, selectedPaths, expanded })
  useLayoutEffect(() => {
    latest.current = { rowProjection, selectedPaths, expanded }
  }, [rowProjection, selectedPaths, expanded])

  const mark = useCallback(
    (node: TreeNode | null, cut: boolean) => {
      const { rowProjection: rows, selectedPaths: selected } = latest.current
      if (!activeWorktreeId) {
        return
      }
      const picked = node && !selected.has(node.path) ? [node] : rows.getRowsByPaths(selected)
      const nodes = getTopLevelFileExplorerNodes(
        (picked.length > 0 ? picked : node ? [node] : []).filter((n) => !n.outsideProject),
        isPathInsideOrEqual
      )
      if (nodes.length === 0) {
        return
      }
      setFileExplorerClipboard({
        worktreeId: activeWorktreeId,
        ownerKey: JSON.stringify(getFileExplorerOperationOwner(activeWorktreeId)),
        nodes,
        cut
      })
      // Keep the existing Copy behavior: a single desktop or SSH file also goes to the OS clipboard.
      if (!cut && nodes.length === 1 && shouldShowCopyFileAction(nodes[0], connectionId)) {
        void copyFileToOsClipboard(nodes[0], connectionId)
      }
    },
    [activeWorktreeId, connectionId]
  )

  const paste = useCallback(
    (node: TreeNode | null) => {
      const marks = getFileExplorerClipboard()
      if (
        !marks ||
        !activeWorktreeId ||
        marks.worktreeId !== activeWorktreeId ||
        marks.ownerKey !== JSON.stringify(getFileExplorerOperationOwner(activeWorktreeId)) ||
        !worktreePath ||
        !displayRootPath ||
        node?.outsideProject
      ) {
        return
      }
      const targets = resolveFileExplorerPasteTargets(marks.nodes, node, displayRootPath)
      if (!targets) {
        reportFileExplorerPasteIntoSource()
        return
      }
      const { expanded: expandedNow } = latest.current
      const collapsed = targets
        .map((target) => target.destDir)
        .filter((dir) => dir !== displayRootPath && !expandedNow.has(dir))
      if (collapsed.length > 0) {
        setDirsExpanded(activeWorktreeId, [...new Set(collapsed)], true)
      }
      if (marks.cut) {
        // A Cut pasted into its own folder is already in place.
        const moves = targets.filter((target) => dirname(target.source.path) !== target.destDir)
        void pasteFileExplorerMoves({
          worktreeId: activeWorktreeId,
          worktreePath,
          targets: moves,
          moveDrop
        }).then((failed) => keepFailedFileExplorerCutMarks(marks, failed))
        return
      }
      const listDir = async (dirPath: string): Promise<DirEntry[]> => {
        let listing = await readFileExplorerDirectory(activeWorktreeId, worktreePath, dirPath)
        const entries = [...listing.entries]
        while (listing.more) {
          listing = await readFileExplorerDirectory(activeWorktreeId, worktreePath, dirPath, {
            after: listing.more.after
          })
          entries.push(...listing.entries)
        }
        return entries
      }
      void pasteFileExplorerCopies({
        worktreeId: activeWorktreeId,
        worktreePath,
        targets,
        refreshDir,
        listDir,
        confirm
      })
    },
    [
      activeWorktreeId,
      confirm,
      displayRootPath,
      moveDrop,
      refreshDir,
      setDirsExpanded,
      worktreePath
    ]
  )

  const canPaste =
    clipboard !== null &&
    clipboard.worktreeId === activeWorktreeId &&
    clipboard.ownerKey === ownerKey
  const cutPaths = useMemo(
    () =>
      canPaste && clipboard?.cut ? new Set(clipboard.nodes.map((node) => node.path)) : NO_PATHS,
    [canPaste, clipboard]
  )
  return {
    cut: useCallback((node: TreeNode | null) => mark(node, true), [mark]),
    copy: useCallback((node: TreeNode | null) => mark(node, false), [mark]),
    paste,
    canPaste,
    cutPaths
  }
}
