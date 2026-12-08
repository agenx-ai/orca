import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { useAppStore } from '@/store/index'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { dirname, getRelativePathInsideRoot } from '@/lib/path'
import type { DirEntry } from '../../../../../../shared/file-listing/directory-entry'
import { isPathInsideOrEqual } from '../../../../../../shared/file-access/cross-platform-path'
import type { FileExplorerOperationOwner, TreeNode } from '../tree/file-explorer-types'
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
  resolveFileExplorerPasteDir,
  resolveFileExplorerPasteTargets,
  setFileExplorerClipboard,
  useFileExplorerClipboard,
  type FileExplorerClipboard
} from './file-explorer-clipboard'
import {
  pasteFileExplorerCopies,
  pasteFileExplorerMoves,
  reportFileExplorerPasteIntoSource
} from './file-explorer-paste'
import {
  captureFileExplorerImportDestination,
  getFileExplorerImportSequence
} from './useFileExplorerImport'
import {
  hasNewerWindowsOsClipboardSinceMark,
  hasWindowsOsClipboardImportableContent,
  importWindowsOsClipboardSnapshot,
  isWindowsDesktopFileExplorerPasteEnabled,
  readWindowsClipboardSequenceNumber,
  readWindowsExplorerOsClipboard
} from './file-explorer-windows-os-clipboard'
import type { FileExplorerMoveDrop } from './useFileExplorerMoveDrop'

const NO_PATHS: ReadonlySet<string> = new Set()

type PasteScope = { worktreeId: string; worktreePath: string; displayRootPath: string }

async function listAllDirEntries(
  worktreeId: string,
  worktreePath: string,
  dirPath: string
): Promise<DirEntry[]> {
  let listing = await readFileExplorerDirectory(worktreeId, worktreePath, dirPath)
  const entries = [...listing.entries]
  while (listing.more) {
    listing = await readFileExplorerDirectory(worktreeId, worktreePath, dirPath, {
      after: listing.more.after
    })
    entries.push(...listing.entries)
  }
  return entries
}

export type FileExplorerPasteOptions = {
  /** Allow Windows desktop OS file/image paste; keyboard paste sets this only while the tree is focused. */
  allowOsPaste?: boolean
}

export type FileExplorerClipboardCommands = {
  /** Act on the selection when `node` belongs to it (or is null), else on `node` alone. */
  cut: (node: TreeNode | null) => void
  copy: (node: TreeNode | null) => void
  /** Into `node` when it is a folder, beside it when a file, into the shown root when null. */
  paste: (node: TreeNode | null, options?: FileExplorerPasteOptions) => void
  /** Marks from this workspace paste; on Windows desktop, OS file/image paste also uses this route. */
  canPaste: boolean
  cutPaths: ReadonlySet<string>
}

export function useFileExplorerClipboardCommands({
  activeWorktreeId,
  worktreePath,
  displayRootPath,
  connectionId,
  operationOwner,
  rowProjection,
  selectedPaths,
  expanded,
  refreshDir,
  setSelectedPath,
  moveDrop
}: {
  activeWorktreeId: string | null
  worktreePath: string | null
  displayRootPath: string | null
  connectionId: string | null
  operationOwner?: FileExplorerOperationOwner
  rowProjection: FileExplorerRowProjection
  selectedPaths: Set<string>
  expanded: Set<string>
  refreshDir: (dirPath: string) => Promise<void>
  setSelectedPath?: (path: string | null) => void
  moveDrop: FileExplorerMoveDrop
}): FileExplorerClipboardCommands {
  const clipboard = useFileExplorerClipboard()
  const ownerKey = useAppStore((s) =>
    JSON.stringify(getFileExplorerOperationOwnerFromState(s, activeWorktreeId))
  )
  const setDirsExpanded = useAppStore((s) => s.setDirsExpanded)
  const confirm = useConfirmationDialog()
  const latest = useRef({
    activeWorktreeId,
    displayRootPath,
    rowProjection,
    selectedPaths,
    expanded,
    setSelectedPath
  })
  useLayoutEffect(() => {
    latest.current = {
      activeWorktreeId,
      displayRootPath,
      rowProjection,
      selectedPaths,
      expanded,
      setSelectedPath
    }
  }, [activeWorktreeId, displayRootPath, rowProjection, selectedPaths, expanded, setSelectedPath])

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
      const shouldPublishToOs =
        !cut && nodes.length === 1 && shouldShowCopyFileAction(nodes[0], connectionId)
      const isWindowsPaste = isWindowsDesktopFileExplorerPasteEnabled()
      let osClipboardSequence: Promise<number | null> | undefined
      // Keep the existing Copy behavior: a single desktop or SSH file also goes to the OS clipboard.
      // Main serializes writeClipboardFile and sequence reads on one queue so an earlier publish
      // cannot land after a later mark and look like an external Windows copy.
      if (shouldPublishToOs) {
        const publishPromise = copyFileToOsClipboard(nodes[0], connectionId)
        if (isWindowsPaste) {
          osClipboardSequence = publishPromise
            .then((result) =>
              typeof result?.sequenceNumber === 'number'
                ? result.sequenceNumber
                : readWindowsClipboardSequenceNumber()
            )
            .catch(() => readWindowsClipboardSequenceNumber())
        }
      } else if (isWindowsPaste) {
        osClipboardSequence = readWindowsClipboardSequenceNumber()
      }
      setFileExplorerClipboard({
        worktreeId: activeWorktreeId,
        ownerKey: JSON.stringify(getFileExplorerOperationOwner(activeWorktreeId)),
        nodes,
        cut,
        ...(osClipboardSequence ? { osClipboardSequence } : {})
      })
    },
    [activeWorktreeId, connectionId]
  )

  const runInternalPaste = useCallback(
    (marks: FileExplorerClipboard, node: TreeNode | null, scope: PasteScope) => {
      const targets = resolveFileExplorerPasteTargets(marks.nodes, node, scope.displayRootPath)
      if (!targets) {
        reportFileExplorerPasteIntoSource()
        return
      }
      const collapsed = targets
        .map((target) => target.destDir)
        .filter((dir) => dir !== scope.displayRootPath && !latest.current.expanded.has(dir))
      if (collapsed.length > 0) {
        setDirsExpanded(scope.worktreeId, [...new Set(collapsed)], true)
      }
      if (marks.cut) {
        // A Cut pasted into its own folder is already in place.
        const moves = targets.filter((target) => dirname(target.source.path) !== target.destDir)
        void pasteFileExplorerMoves({
          worktreeId: scope.worktreeId,
          worktreePath: scope.worktreePath,
          targets: moves,
          moveDrop
        }).then((failed) => keepFailedFileExplorerCutMarks(marks, failed))
        return
      }
      void pasteFileExplorerCopies({
        worktreeId: scope.worktreeId,
        worktreePath: scope.worktreePath,
        targets,
        refreshDir,
        listDir: (dirPath) => listAllDirEntries(scope.worktreeId, scope.worktreePath, dirPath),
        confirm
      })
    },
    [confirm, moveDrop, refreshDir, setDirsExpanded]
  )

  const paste = useCallback(
    (node: TreeNode | null, options?: FileExplorerPasteOptions) => {
      if (!activeWorktreeId || !worktreePath || !displayRootPath || node?.outsideProject) {
        return
      }
      const scope: PasteScope = { worktreeId: activeWorktreeId, worktreePath, displayRootPath }
      const capturedMarks = getFileExplorerClipboard()
      const hasValidMarks =
        capturedMarks !== null &&
        capturedMarks.worktreeId === scope.worktreeId &&
        capturedMarks.ownerKey === JSON.stringify(getFileExplorerOperationOwner(scope.worktreeId))

      if (options?.allowOsPaste === false || !isWindowsDesktopFileExplorerPasteEnabled()) {
        if (hasValidMarks) {
          runInternalPaste(capturedMarks, node, scope)
        }
        return
      }

      const destinationDir = resolveFileExplorerPasteDir(node, scope.displayRootPath)
      if (getRelativePathInsideRoot(destinationDir, scope.displayRootPath) === null) {
        return
      }
      const capturedDestination = captureFileExplorerImportDestination({
        worktreeId: scope.worktreeId,
        worktreePath: scope.worktreePath,
        destinationDir,
        operationOwner: node?.operationOwner ?? operationOwner
      })
      const importDeps = {
        refreshDir,
        getShownScope: () => ({
          worktreeId: latest.current.activeWorktreeId,
          displayRootPath: latest.current.displayRootPath
        }),
        setSelectedPath: (path: string | null) => latest.current.setSelectedPath?.(path),
        onBeforeImport: (dir: string) => {
          if (dir !== scope.displayRootPath && !latest.current.expanded.has(dir)) {
            setDirsExpanded(scope.worktreeId, [dir], true)
          }
        }
      }

      void (async () => {
        const osSnapshot = await readWindowsExplorerOsClipboard()
        if (hasValidMarks) {
          const baselineSequence = await (capturedMarks.osClipboardSequence ??
            Promise.resolve(null))
          const osClipboardChanged = hasNewerWindowsOsClipboardSinceMark(
            osSnapshot.sequenceNumber,
            baselineSequence
          )
          if (!osClipboardChanged) {
            if (getFileExplorerClipboard() === capturedMarks) {
              runInternalPaste(capturedMarks, node, scope)
            }
            return
          }
          if (getFileExplorerClipboard() === capturedMarks) {
            setFileExplorerClipboard(null)
          }
        }
        if (!hasWindowsOsClipboardImportableContent(osSnapshot)) {
          return
        }
        await importWindowsOsClipboardSnapshot({
          snapshot: osSnapshot,
          destination: capturedDestination,
          sequence: getFileExplorerImportSequence(scope.worktreeId),
          importDeps
        })
      })()
    },
    [
      activeWorktreeId,
      displayRootPath,
      operationOwner,
      refreshDir,
      runInternalPaste,
      setDirsExpanded,
      worktreePath
    ]
  )

  const hasInternalMarks =
    clipboard !== null &&
    clipboard.worktreeId === activeWorktreeId &&
    clipboard.ownerKey === ownerKey
  const canPaste =
    hasInternalMarks ||
    (isWindowsDesktopFileExplorerPasteEnabled() &&
      Boolean(activeWorktreeId && worktreePath && displayRootPath))
  const cutPaths = useMemo(
    () =>
      hasInternalMarks && clipboard?.cut
        ? new Set(clipboard.nodes.map((node) => node.path))
        : NO_PATHS,
    [hasInternalMarks, clipboard]
  )
  return {
    cut: useCallback((node: TreeNode | null) => mark(node, true), [mark]),
    copy: useCallback((node: TreeNode | null) => mark(node, false), [mark]),
    paste,
    canPaste,
    cutPaths
  }
}
