import { useCallback, useEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { FilesystemPathFlavor } from '../../../../../../shared/file-access/filesystem-path-flavor'
import type { TreeNode } from '../../../right-sidebar/file-explorer/tree/file-explorer-types'
import {
  openBreadcrumbFileInCurrentGroup,
  openOutsideProjectBreadcrumbFile,
  showSymlinkOpenErrorToast,
  statBreadcrumbSymlinkTarget
} from './editor-breadcrumb-open-action'
import {
  flattenBreadcrumbTree,
  type BreadcrumbSegment,
  type BreadcrumbTreeDirState,
  type BreadcrumbVisibleRow
} from './editor-path-breadcrumbs'
import { shouldOpenBreadcrumbNodeDirectly } from './editor-path-breadcrumbs-outside'
import {
  BreadcrumbInteractionQueue,
  BreadcrumbInteractionSupersededError
} from './breadcrumb-interaction-guard'
import { useBreadcrumbDirectoryTree } from './use-breadcrumb-directory-tree'

export type UseEditorBreadcrumbPickerParams = {
  activeFile: OpenFile
  viewStateId?: string
  ownerWorktreeId: string
  executionHostId?: ExecutionHostId
  worktreePath: string
  segment: BreadcrumbSegment
  /** The active file lies outside the project; every listed directory does too. */
  outsideProject?: boolean
  /** Owner environment for an outside-project file; its server directory browser lists the folders. */
  outsideProjectEnvironmentId?: string
  /** Spelling the owner host uses for paths, so server reads keep it. */
  outsideProjectPathFlavor?: FilesystemPathFlavor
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
  outsideProject = false,
  outsideProjectEnvironmentId,
  outsideProjectPathFlavor,
  onClose
}: UseEditorBreadcrumbPickerParams): UseEditorBreadcrumbPickerResult {
  const t = useTranslate()
  const {
    dirCache,
    expandedDirs,
    focusedPath,
    setFocusedPath,
    mountedRef,
    rootLoading,
    loadDirectory,
    loadMoreDirectory,
    toggleFolder,
    markDirectoryFromSymlink
  } = useBreadcrumbDirectoryTree({
    ownerWorktreeId,
    executionHostId,
    worktreePath,
    segment,
    outsideProject,
    ...(outsideProjectEnvironmentId === undefined ? {} : { outsideProjectEnvironmentId }),
    ...(outsideProjectPathFlavor === undefined ? {} : { outsideProjectPathFlavor })
  })
  const interactionQueueRef = useRef<BreadcrumbInteractionQueue | null>(null)
  if (interactionQueueRef.current === null) {
    interactionQueueRef.current = new BreadcrumbInteractionQueue()
  }
  useEffect(() => {
    const queue = interactionQueueRef.current
    return () => queue?.invalidate()
  }, [])

  const activateNode = useCallback(
    async (node: TreeNode): Promise<void> => {
      const interaction = interactionQueueRef.current!.begin()
      setFocusedPath(node.path)
      if (node.isDirectory) {
        toggleFolder(node)
        return
      }
      const isCurrent = (): boolean => mountedRef.current && interaction.isCurrent()
      let escapesWorktree = false
      if (node.isSymlink) {
        const target = await statBreadcrumbSymlinkTarget(
          ownerWorktreeId,
          worktreePath,
          node.path,
          executionHostId,
          outsideProject
        )
        if (!isCurrent()) {
          return
        }
        escapesWorktree = target?.escapesWorktree === true
        if (target?.isDirectory) {
          const loaded = await loadDirectory(node.path, node.depth, {
            followProjectFolderLink: true,
            parentOutsideProject: node.outsideProject === true || escapesWorktree
          })
          if (!isCurrent()) {
            return
          }
          if (loaded) {
            markDirectoryFromSymlink(node.path)
          } else {
            showSymlinkOpenErrorToast(t)
          }
          return
        }
      }
      if (shouldOpenBreadcrumbNodeDirectly(outsideProject)) {
        // Why: outside-project files need the host grant or user-named access the direct-path open mints.
        try {
          await openOutsideProjectBreadcrumbFile({
            activeFile,
            ...(viewStateId === undefined ? {} : { viewStateId }),
            ownerWorktreeId,
            worktreePath,
            node,
            assertInteractionCurrent: interaction.assertCurrent
          })
        } catch (error) {
          if (error instanceof BreadcrumbInteractionSupersededError) {
            return
          }
          if (!isCurrent()) {
            return
          }
          toast.error(
            extractIpcErrorMessage(error, t('editor.breadcrumbs.openFailed', 'Unable to open file'))
          )
          return
        }
        if (isCurrent()) {
          onClose()
        }
        return
      }
      if (
        interaction.isCurrent() &&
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
      markDirectoryFromSymlink,
      mountedRef,
      onClose,
      outsideProject,
      ownerWorktreeId,
      setFocusedPath,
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
    rootLoading,
    rows,
    toggleFolder,
    activateNode,
    loadMoreDirectory
  }
}
