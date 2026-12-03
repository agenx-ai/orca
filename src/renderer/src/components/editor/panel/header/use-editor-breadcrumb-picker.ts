import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { getFileExplorerOperationOwner } from '../../../right-sidebar/file-explorer/navigation/file-explorer-operation-owner'
import { readFileExplorerDirectory } from '../../../right-sidebar/file-explorer/tree/file-explorer-directory-listing'
import type { TreeNode } from '../../../right-sidebar/file-explorer/tree/file-explorer-types'
import {
  openBreadcrumbFileInCurrentGroup,
  showSymlinkOpenErrorToast,
  statBreadcrumbSymlinkTarget
} from './editor-breadcrumb-open-action'
import {
  breadcrumbEntriesToTreeNodes,
  flattenBreadcrumbTree,
  markBreadcrumbSymlinkAsDirectory,
  mergeUniqueBreadcrumbNodes,
  type BreadcrumbSegment,
  type BreadcrumbTreeDirState,
  type BreadcrumbVisibleRow
} from './editor-path-breadcrumbs'

export type UseEditorBreadcrumbPickerParams = {
  activeFile: OpenFile
  viewStateId?: string
  ownerWorktreeId: string
  executionHostId?: ExecutionHostId
  worktreePath: string
  segment: BreadcrumbSegment
  onClose: () => void
}

export type UseEditorBreadcrumbPickerResult = {
  dirCache: Readonly<Record<string, BreadcrumbTreeDirState>>
  expandedDirs: ReadonlySet<string>
  focusedPath: string | null
  setFocusedPath: (path: string | null) => void
  rootLoading: boolean
  rows: BreadcrumbVisibleRow[]
  toggleFolder: (node: TreeNode) => void
  activateNode: (node: TreeNode) => Promise<void>
  loadMoreDirectory: (dirPath: string, depth: number) => Promise<void>
}

export function useEditorBreadcrumbPicker({
  activeFile,
  viewStateId,
  ownerWorktreeId,
  executionHostId,
  worktreePath,
  segment,
  onClose
}: UseEditorBreadcrumbPickerParams): UseEditorBreadcrumbPickerResult {
  const t = useTranslate()
  const [dirCache, setDirCache] = useState<Record<string, BreadcrumbTreeDirState>>(() => ({
    [segment.parentDirPath]: { children: [], loading: true }
  }))
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set())
  const [focusedPath, setFocusedPath] = useState<string | null>(segment.path)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadDirectory = useCallback(
    async (
      dirPath: string,
      parentDepth: number,
      options?: { followProjectFolderLink?: boolean; parentOutsideProject?: boolean }
    ): Promise<boolean> => {
      setDirCache((prev) => ({
        ...prev,
        [dirPath]: {
          children: prev[dirPath]?.children ?? [],
          loading: true,
          more: prev[dirPath]?.more,
          operationOwner: prev[dirPath]?.operationOwner,
          outsideProject: prev[dirPath]?.outsideProject
        }
      }))
      try {
        const operationOwner = getFileExplorerOperationOwner(ownerWorktreeId, executionHostId)
        const listing = await readFileExplorerDirectory(ownerWorktreeId, worktreePath, dirPath, {
          wakeWslDistro: true,
          operationOwner,
          ...(options?.followProjectFolderLink ? { followProjectFolderLink: true } : {})
        })
        if (!mountedRef.current) {
          return false
        }
        const outsideProject =
          options?.parentOutsideProject === true || listing.outsideProject === true
        const children = breadcrumbEntriesToTreeNodes(
          listing.entries,
          dirPath,
          parentDepth,
          worktreePath,
          listing.operationOwner,
          segment.path,
          outsideProject
        )
        const nextEntry: BreadcrumbTreeDirState = {
          children,
          loading: false,
          more: listing.more,
          operationOwner: listing.operationOwner
        }
        if (outsideProject) {
          nextEntry.outsideProject = true
        }
        setDirCache((prev) => ({ ...prev, [dirPath]: nextEntry }))
        return true
      } catch (error) {
        if (!mountedRef.current) {
          return false
        }
        const message = extractIpcErrorMessage(
          error,
          t('editor.breadcrumbs.loadFailed', 'Unable to list directory')
        )
        setDirCache((prev) => ({
          ...prev,
          [dirPath]: { children: prev[dirPath]?.children ?? [], loading: false, error: message }
        }))
        return false
      }
    },
    [executionHostId, ownerWorktreeId, segment.path, t, worktreePath]
  )

  const loadMoreDirectory = useCallback(
    async (dirPath: string, depth: number): Promise<void> => {
      const current = dirCache[dirPath]
      if (!current?.more || current.loading) {
        return
      }
      setDirCache((prev) => ({
        ...prev,
        [dirPath]: { ...current, loading: true, error: undefined }
      }))
      try {
        const operationOwner = getFileExplorerOperationOwner(ownerWorktreeId, executionHostId)
        const listing = await readFileExplorerDirectory(ownerWorktreeId, worktreePath, dirPath, {
          paged: true,
          after: current.more.after,
          wakeWslDistro: true,
          operationOwner
        })
        if (!mountedRef.current) {
          return
        }
        const outsideProject = current.outsideProject === true || listing.outsideProject === true
        const incoming = breadcrumbEntriesToTreeNodes(
          listing.entries,
          dirPath,
          depth - 1,
          worktreePath,
          listing.operationOwner,
          segment.path,
          outsideProject
        )
        setDirCache((prev) => {
          const latest = prev[dirPath]
          const nextEntry: BreadcrumbTreeDirState = {
            children: mergeUniqueBreadcrumbNodes(latest?.children ?? [], incoming),
            loading: false,
            more: listing.more,
            operationOwner: listing.operationOwner
          }
          if (outsideProject) {
            nextEntry.outsideProject = true
          }
          return { ...prev, [dirPath]: nextEntry }
        })
      } catch (error) {
        if (!mountedRef.current) {
          return
        }
        const message = extractIpcErrorMessage(
          error,
          t('editor.breadcrumbs.loadFailed', 'Unable to list directory')
        )
        setDirCache((prev) => ({
          ...prev,
          [dirPath]: { ...(prev[dirPath] ?? current), loading: false, error: message }
        }))
      }
    },
    [dirCache, executionHostId, ownerWorktreeId, segment.path, t, worktreePath]
  )

  useEffect(() => {
    void loadDirectory(segment.parentDirPath, -1)
  }, [loadDirectory, segment.parentDirPath])

  const toggleFolder = useCallback(
    (node: TreeNode): void => {
      setFocusedPath(node.path)
      if (expandedDirs.has(node.path)) {
        setExpandedDirs((prev) => {
          const next = new Set(prev)
          next.delete(node.path)
          return next
        })
        return
      }
      setExpandedDirs((prev) => new Set(prev).add(node.path))
      const existing = dirCache[node.path]
      if (!existing || existing.error !== undefined) {
        void loadDirectory(node.path, node.depth, {
          followProjectFolderLink: node.isSymlink === true || node.outsideProject === true,
          parentOutsideProject: node.outsideProject === true
        })
      }
    },
    [dirCache, expandedDirs, loadDirectory]
  )

  const activateNode = useCallback(
    async (node: TreeNode): Promise<void> => {
      setFocusedPath(node.path)
      if (node.isDirectory) {
        toggleFolder(node)
        return
      }
      let escapesWorktree = false
      if (node.isSymlink) {
        const target = await statBreadcrumbSymlinkTarget(
          ownerWorktreeId,
          worktreePath,
          node.path,
          executionHostId
        )
        if (!mountedRef.current) {
          return
        }
        escapesWorktree = target?.escapesWorktree === true
        if (target?.isDirectory) {
          const loaded = await loadDirectory(node.path, node.depth, {
            followProjectFolderLink: true,
            parentOutsideProject: node.outsideProject === true || escapesWorktree
          })
          if (loaded) {
            setDirCache((prev) => markBreadcrumbSymlinkAsDirectory(prev, node.path))
            setExpandedDirs((prev) => new Set(prev).add(node.path))
          } else {
            showSymlinkOpenErrorToast(t)
          }
          return
        }
      }
      if (
        openBreadcrumbFileInCurrentGroup({
          activeFile,
          viewStateId,
          ownerWorktreeId,
          executionHostId,
          node,
          escapesWorktree
        })
      ) {
        onClose()
      }
    },
    [
      activeFile,
      executionHostId,
      loadDirectory,
      onClose,
      ownerWorktreeId,
      t,
      toggleFolder,
      viewStateId,
      worktreePath
    ]
  )

  const rows = useMemo(
    () => flattenBreadcrumbTree(segment.parentDirPath, dirCache, expandedDirs),
    [dirCache, expandedDirs, segment.parentDirPath]
  )

  return {
    dirCache,
    expandedDirs,
    focusedPath,
    setFocusedPath,
    rootLoading: dirCache[segment.parentDirPath]?.loading === true,
    rows,
    toggleFolder,
    activateNode,
    loadMoreDirectory
  }
}
