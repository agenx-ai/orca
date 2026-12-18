import { fileExplorerOwnerReadOnly } from '../tree/file-explorer-types'
import { useCallback, useRef } from 'react'
import type React from 'react'
import type { RefObject } from 'react'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'
import { toast } from 'sonner'
import type { EditorOpenTargetOptions } from '@/store/slices/editor/types/open-file'
import type { TreeNode } from '../tree/file-explorer-types'
import { FILE_EXPLORER_DRAGGABLE_SELECTOR } from './file-explorer-drag-scroll-marker'
import { compareFileExplorerNodes } from './file-explorer-file-comparison'
import { translate } from '@/i18n/i18n'
import {
  getFileExplorerOwnerUnresolvedMessage,
  requireMatchingFileExplorerOperationRoute
} from '../navigation/file-explorer-operation-owner'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  fileExplorerNodeTabRelativePath,
  probeFileExplorerSymlinkTarget
} from '../tree/file-explorer-directory-listing'

type UseFileExplorerHandlersParams = {
  activeWorktreeId: string | null
  runtimeEnvironmentId?: string | null
  openFile: (
    params: {
      filePath: string
      relativePath: string
      worktreeId: string
      language: string
      mode: 'edit'
      runtimeEnvironmentId?: string | null
      readOnly?: boolean
    },
    options?: {
      preview?: boolean
      suppressActiveRuntimeFallback?: boolean
      focusEditor?: boolean
      placementWorkspaceId?: string
      targetGroupId?: string
      executionHostId?: ExecutionHostId
    }
  ) => string | Promise<string | undefined>
  makePreviewFilePermanent: (fileId: string) => void
  toggleDir: (worktreeId: string, dirPath: string) => void
  canToggleDirectories?: boolean
  loadDir: (
    dirPath: string,
    depth: number,
    options?: { force?: boolean; failOnError?: boolean; wakeWslDistro?: boolean }
  ) => Promise<boolean>
  statPath: (path: string) => Promise<{ isDirectory: boolean; escapesWorktree?: boolean }>
  markPathAsDirectory: (path: string) => void
  setSelectedPath: (path: string) => void
  scrollRef: RefObject<HTMLDivElement | null>
}

type UseFileExplorerHandlersReturn = {
  handleClick: (node: TreeNode) => void
  handleDoubleClick: (node: TreeNode) => void
  handleCompareSelected: (files: readonly [TreeNode, TreeNode]) => void
  handleWheelCapture: (e: React.WheelEvent<HTMLDivElement>) => void
}

type OpenFileParams = Parameters<UseFileExplorerHandlersParams['openFile']>[0]
type OpenFileOptions = Parameters<UseFileExplorerHandlersParams['openFile']>[1]

export function openFileExplorerTreeNode(args: {
  node: TreeNode
  worktreeId: string
  escapesWorktree?: boolean
  executionHostId?: ExecutionHostId
  preview?: boolean
  openFile: (params: OpenFileParams, options?: OpenFileOptions) => void
  openOptions?: Pick<
    EditorOpenTargetOptions,
    'placementWorkspaceId' | 'targetGroupId' | 'executionHostId'
  >
}): boolean {
  const {
    node,
    worktreeId,
    escapesWorktree = false,
    executionHostId,
    preview,
    openFile,
    openOptions
  } = args
  let fileRuntimeEnvironmentId: string | null
  try {
    const route = requireMatchingFileExplorerOperationRoute(
      worktreeId,
      node.operationOwner,
      executionHostId
    )
    fileRuntimeEnvironmentId = runtimeTargetEnvironmentId(route.target)
  } catch {
    toast.error(getFileExplorerOwnerUnresolvedMessage())
    return false
  }
  openFile(
    {
      filePath: node.path,
      // Outside-project links use user-named absolute paths so reopening after restart preserves authorization.
      relativePath: escapesWorktree ? node.path : fileExplorerNodeTabRelativePath(node),
      worktreeId,
      runtimeEnvironmentId: fileRuntimeEnvironmentId ?? undefined,
      ...(fileExplorerOwnerReadOnly(node.operationOwner) ? { readOnly: true } : {}),
      language: detectLanguage(node.name),
      mode: 'edit'
    },
    {
      ...openOptions,
      preview: preview ?? true,
      // Hand focus to the editor even if rich-editor mounting finishes after the row takes browser focus.
      focusEditor: true,
      // Suppress runtime fallback for explicit local opens.
      suppressActiveRuntimeFallback: fileRuntimeEnvironmentId === null
    }
  )
  return true
}

export async function activateFileExplorerNode(args: {
  node: TreeNode
  activeWorktreeId: string | null
  runtimeEnvironmentId?: string | null
  openFile: UseFileExplorerHandlersParams['openFile']
  toggleDir: (worktreeId: string, dirPath: string) => void
  canToggleDirectories?: boolean
  loadDir: UseFileExplorerHandlersParams['loadDir']
  statPath: UseFileExplorerHandlersParams['statPath']
  markPathAsDirectory: (path: string) => void
  setSelectedPath: (path: string) => void
  preview?: boolean
}): Promise<void> {
  const {
    node,
    activeWorktreeId,
    openFile,
    toggleDir,
    canToggleDirectories = true,
    loadDir,
    statPath,
    markPathAsDirectory,
    setSelectedPath
  } = args
  if (!activeWorktreeId) {
    return
  }
  setSelectedPath(node.path)
  if (node.isDirectory) {
    if (!canToggleDirectories) {
      return
    }
    toggleDir(activeWorktreeId, node.path)
    return
  }
  const target = node.isSymlink ? await probeFileExplorerSymlinkTarget(node.path, statPath) : null
  if (target?.isDirectory) {
    if (args.preview === false) {
      return
    }
    // A user's expand may start a stopped WSL distro.
    const loadedAsDirectory = await loadDir(node.path, node.depth, {
      force: true,
      failOnError: true,
      wakeWslDistro: true
    })
    if (loadedAsDirectory) {
      markPathAsDirectory(node.path)
      if (canToggleDirectories) {
        toggleDir(activeWorktreeId, node.path)
      }
    } else {
      toast.error(
        translate(
          'auto.components.right.sidebar.useFileExplorerHandlers.32cd9fd991',
          'Cannot open symlink target'
        )
      )
    }
    return
  }
  openFileExplorerTreeNode({
    node,
    worktreeId: activeWorktreeId,
    escapesWorktree: target?.escapesWorktree === true,
    preview: args.preview,
    openFile
  })
}

export function useFileExplorerHandlers({
  activeWorktreeId,
  runtimeEnvironmentId,
  openFile,
  makePreviewFilePermanent,
  toggleDir,
  canToggleDirectories = true,
  loadDir,
  statPath,
  markPathAsDirectory,
  setSelectedPath,
  scrollRef
}: UseFileExplorerHandlersParams): UseFileExplorerHandlersReturn {
  const lastClick = useRef<{
    worktreeId: string | null
    path: string
    fileId?: string
  } | null>(null)
  const openNode = useCallback(
    (node: TreeNode, preview: boolean) => {
      const click: NonNullable<typeof lastClick.current> = {
        worktreeId: activeWorktreeId,
        path: node.path
      }
      if (preview) {
        lastClick.current = click
      }
      void activateFileExplorerNode({
        node,
        activeWorktreeId,
        runtimeEnvironmentId,
        openFile: (file, options) => {
          const opened = openFile(file, options)
          if (typeof opened === 'string') {
            click.fileId = opened
          } else if (preview) {
            void opened.then((fileId) => {
              click.fileId = fileId
            })
          }
          return opened
        },
        toggleDir,
        canToggleDirectories,
        loadDir,
        statPath,
        markPathAsDirectory,
        setSelectedPath,
        preview
      })
    },
    [
      activeWorktreeId,
      runtimeEnvironmentId,
      canToggleDirectories,
      loadDir,
      markPathAsDirectory,
      openFile,
      statPath,
      toggleDir,
      setSelectedPath
    ]
  )

  const handleClick = useCallback((node: TreeNode) => openNode(node, true), [openNode])
  const handleDoubleClick = useCallback(
    (node: TreeNode) => {
      if (!activeWorktreeId || node.isDirectory) {
        return
      }
      const click = lastClick.current
      if (click?.worktreeId === activeWorktreeId && click.path === node.path && click.fileId) {
        makePreviewFilePermanent(click.fileId)
      } else {
        openNode(node, false)
      }
    },
    [activeWorktreeId, makePreviewFilePermanent, openNode]
  )

  const handleCompareSelected = useCallback(
    (files: readonly [TreeNode, TreeNode]) => {
      if (activeWorktreeId) {
        void compareFileExplorerNodes({
          files,
          worktreeId: activeWorktreeId,
          statPath,
          markPathAsDirectory
        })
      }
    },
    [activeWorktreeId, statPath, markPathAsDirectory]
  )

  const handleWheelCapture = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      const container = scrollRef.current
      if (!container || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) {
        return
      }
      const target = e.target
      if (!(target instanceof Element) || !target.closest(FILE_EXPLORER_DRAGGABLE_SELECTOR)) {
        return
      }
      if (container.scrollHeight <= container.clientHeight) {
        return
      }
      e.preventDefault()
      container.scrollTop += e.deltaY
    },
    [scrollRef]
  )

  return { handleClick, handleDoubleClick, handleCompareSelected, handleWheelCapture }
}
