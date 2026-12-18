import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { FilesystemPathFlavor } from '../../../../../../shared/file-access/filesystem-path-flavor'
import { getFileExplorerOperationOwner } from '../../../right-sidebar/file-explorer/navigation/file-explorer-operation-owner'
import {
  readFileExplorerDirectory,
  readOutsideProjectServerDirectory
} from '../../../right-sidebar/file-explorer/tree/file-explorer-directory-listing'
import type { TreeNode } from '../../../right-sidebar/file-explorer/tree/file-explorer-types'
import {
  breadcrumbEntriesToTreeNodes,
  markBreadcrumbSymlinkAsDirectory,
  mergeUniqueBreadcrumbNodes,
  type BreadcrumbSegment,
  type BreadcrumbTreeDirState
} from './editor-path-breadcrumbs'
import {
  breadcrumbOutsideProjectListingSource,
  outsideProjectDirectoryBrowsePath
} from './editor-path-breadcrumbs-outside'

export type BreadcrumbDirectoryTreeParams = {
  ownerWorktreeId: string
  executionHostId?: ExecutionHostId
  worktreePath: string
  segment: BreadcrumbSegment
  outsideProject: boolean
  outsideProjectEnvironmentId?: string
  outsideProjectPathFlavor?: FilesystemPathFlavor
}

export function useBreadcrumbDirectoryTree({
  ownerWorktreeId,
  executionHostId,
  worktreePath,
  segment,
  outsideProject,
  outsideProjectEnvironmentId,
  outsideProjectPathFlavor
}: BreadcrumbDirectoryTreeParams) {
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
        const listingEnvironmentId =
          breadcrumbOutsideProjectListingSource({
            outsideProject,
            ...(outsideProjectEnvironmentId === undefined
              ? {}
              : { environmentId: outsideProjectEnvironmentId })
          }) === 'server-browse'
            ? outsideProjectEnvironmentId
            : undefined
        const listing = listingEnvironmentId
          ? await readOutsideProjectServerDirectory(
              listingEnvironmentId,
              outsideProjectDirectoryBrowsePath(dirPath, outsideProjectPathFlavor ?? 'posix'),
              operationOwner
            )
          : await readFileExplorerDirectory(ownerWorktreeId, worktreePath, dirPath, {
              wakeWslDistro: true,
              operationOwner,
              ...(options?.followProjectFolderLink ? { followProjectFolderLink: true } : {}),
              ...(outsideProject ? { outsideProject: true } : {})
            })
        if (!mountedRef.current) {
          return false
        }
        const listedOutsideProject =
          options?.parentOutsideProject === true || listing.outsideProject === true
        const children = breadcrumbEntriesToTreeNodes(
          listing.entries,
          dirPath,
          parentDepth,
          worktreePath,
          listing.operationOwner,
          segment.path,
          listedOutsideProject
        )
        const nextEntry: BreadcrumbTreeDirState = {
          children,
          loading: false,
          more: listing.more,
          operationOwner: listing.operationOwner
        }
        if (listedOutsideProject) {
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
    [
      executionHostId,
      outsideProject,
      outsideProjectEnvironmentId,
      outsideProjectPathFlavor,
      ownerWorktreeId,
      segment.path,
      t,
      worktreePath
    ]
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
        const listingEnvironmentId =
          breadcrumbOutsideProjectListingSource({
            outsideProject,
            ...(outsideProjectEnvironmentId === undefined
              ? {}
              : { environmentId: outsideProjectEnvironmentId })
          }) === 'server-browse'
            ? outsideProjectEnvironmentId
            : undefined
        const listing = listingEnvironmentId
          ? await readOutsideProjectServerDirectory(
              listingEnvironmentId,
              outsideProjectDirectoryBrowsePath(dirPath, outsideProjectPathFlavor ?? 'posix'),
              operationOwner
            )
          : await readFileExplorerDirectory(ownerWorktreeId, worktreePath, dirPath, {
              paged: true,
              after: current.more.after,
              wakeWslDistro: true,
              operationOwner,
              ...(outsideProject ? { outsideProject: true } : {})
            })
        if (!mountedRef.current) {
          return
        }
        const listedOutsideProject =
          current.outsideProject === true || listing.outsideProject === true
        const incoming = breadcrumbEntriesToTreeNodes(
          listing.entries,
          dirPath,
          depth - 1,
          worktreePath,
          listing.operationOwner,
          segment.path,
          listedOutsideProject
        )
        setDirCache((prev) => {
          const latest = prev[dirPath]
          const nextEntry: BreadcrumbTreeDirState = {
            children: mergeUniqueBreadcrumbNodes(latest?.children ?? [], incoming),
            loading: false,
            more: listing.more,
            operationOwner: listing.operationOwner
          }
          if (listedOutsideProject) {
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
    [
      dirCache,
      executionHostId,
      outsideProject,
      outsideProjectEnvironmentId,
      outsideProjectPathFlavor,
      ownerWorktreeId,
      segment.path,
      t,
      worktreePath
    ]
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

  const markDirectoryFromSymlink = useCallback((targetPath: string): void => {
    setDirCache((prev) => markBreadcrumbSymlinkAsDirectory(prev, targetPath))
    setExpandedDirs((prev) => new Set(prev).add(targetPath))
  }, [])

  return {
    dirCache,
    expandedDirs,
    focusedPath,
    setFocusedPath,
    mountedRef,
    rootLoading: dirCache[segment.parentDirPath]?.loading === true,
    loadDirectory,
    loadMoreDirectory,
    toggleFolder,
    markDirectoryFromSymlink
  }
}
