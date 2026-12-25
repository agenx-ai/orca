import { useEffect, useMemo, useState } from 'react'
import type { FsChangedPayload } from '../../../../../../shared/file-watch/filesystem-change-event'
import { normalizeRuntimePathForComparison } from '../../../../../../shared/file-access/cross-platform-path'
import { isPathOutsideAllowedDirectoriesError } from '../../../../../../shared/file-access/local-file-access'
import { useAppStore } from '@/store/index'
import { statRuntimePath } from '@/runtime/files/metadata/runtime-file-metadata-client'
import { getRemoteFileArgs } from '@/runtime/files/runtime-file-routing'
import { projectFolderLinkAccess } from '@/lib/files/access/local-file-access'
import {
  isWorktreeCatchUpPayload,
  ORCA_WORKTREE_FILE_CHANGE_EVENT
} from '@/runtime/files/watching/worktree-file-change-event'
import type { DirCache, FileExplorerOperationOwner } from '../tree/file-explorer-types'
import {
  getFileExplorerOperationOwner,
  getFileExplorerOperationRoute
} from '../navigation/file-explorer-operation-owner'
import { getFileExplorerWatchRuntimeEnvironmentId } from '../watching/file-explorer-watch-transport'
import {
  createFileExplorerHoverStatCache,
  type FileExplorerHoverStat
} from './file-explorer-hover-stat'

export type FileExplorerHoverStatLoader = {
  get: (path: string, now?: number) => FileExplorerHoverStat | null
  load: (
    path: string,
    options?: { owner?: FileExplorerOperationOwner; outsideProject?: boolean }
  ) => Promise<FileExplorerHoverStat | null>
  subscribeInvalidation: (listener: (normalizedPath: string | null) => void) => () => void
}

export function useFileExplorerHoverStat({
  activeWorktreeId,
  worktreePath,
  operationOwner,
  rootCache
}: {
  activeWorktreeId: string | null
  worktreePath: string | null
  operationOwner?: FileExplorerOperationOwner
  rootCache?: DirCache
}): FileExplorerHoverStatLoader {
  const [cache] = useState(() => createFileExplorerHoverStatCache())
  const activeRuntimeEnvironmentId = useAppStore((s) =>
    getFileExplorerWatchRuntimeEnvironmentId(s, activeWorktreeId, operationOwner)
  )

  useEffect(() => {
    cache.clear()
  }, [cache, activeWorktreeId, worktreePath, rootCache])

  useEffect(() => {
    if (!worktreePath || !activeWorktreeId || activeRuntimeEnvironmentId === undefined) {
      return
    }
    const normalizedRoot = normalizeRuntimePathForComparison(worktreePath)

    const handleFsChanged = (payload: FsChangedPayload): void => {
      if (normalizeRuntimePathForComparison(payload.worktreePath) !== normalizedRoot) {
        return
      }
      for (const evt of payload.events) {
        if (evt.kind === 'overflow') {
          cache.clear()
          return
        }
        cache.invalidate(evt.absolutePath)
        if (evt.kind === 'rename' && evt.oldAbsolutePath) {
          cache.invalidate(evt.oldAbsolutePath)
        }
      }
    }

    const handleRuntimeChange = (
      event: WindowEventMap[typeof ORCA_WORKTREE_FILE_CHANGE_EVENT]
    ): void => {
      if (event.detail.runtimeEnvironmentId === activeRuntimeEnvironmentId) {
        handleFsChanged(event.detail.payload)
      }
    }

    const handleCatchUp = (event: WindowEventMap[typeof ORCA_WORKTREE_FILE_CHANGE_EVENT]): void => {
      if (
        event.detail.runtimeEnvironmentId === null &&
        isWorktreeCatchUpPayload(event.detail.payload)
      ) {
        handleFsChanged(event.detail.payload)
      }
    }

    let unsubscribeListener: (() => void) | null = null
    if (activeRuntimeEnvironmentId?.trim()) {
      window.addEventListener(ORCA_WORKTREE_FILE_CHANGE_EVENT, handleRuntimeChange)
    } else {
      unsubscribeListener = window.api.fs.onFsChanged(handleFsChanged)
      window.addEventListener(ORCA_WORKTREE_FILE_CHANGE_EVENT, handleCatchUp)
    }

    return () => {
      window.removeEventListener(ORCA_WORKTREE_FILE_CHANGE_EVENT, handleRuntimeChange)
      window.removeEventListener(ORCA_WORKTREE_FILE_CHANGE_EVENT, handleCatchUp)
      unsubscribeListener?.()
    }
  }, [cache, activeWorktreeId, worktreePath, activeRuntimeEnvironmentId])

  return useMemo(
    () => ({
      get: (path, now) => cache.get(path, now),
      subscribeInvalidation: (listener) => cache.subscribeInvalidation(listener),
      load: (path, options) =>
        cache.load(path, async () => {
          const resolvedOwner = options?.owner ?? getFileExplorerOperationOwner(activeWorktreeId)
          const route = getFileExplorerOperationRoute(resolvedOwner)
          if (!route) {
            return null
          }
          const context = {
            target: route.target,
            worktreeId: activeWorktreeId,
            worktreePath,
            connectionId: route.connectionId
          }
          const isRemoteOutside =
            route.target.kind === 'environment' &&
            (options?.outsideProject === true || getRemoteFileArgs(context, path) === null)
          let stat: Awaited<ReturnType<typeof statRuntimePath>>
          try {
            stat = await statRuntimePath(
              context,
              path,
              options?.outsideProject ? projectFolderLinkAccess() : undefined,
              isRemoteOutside ? { allowOutsideWorkspace: true } : undefined
            )
          } catch (error) {
            if (
              route.target.kind !== 'environment' ||
              isRemoteOutside ||
              !isPathOutsideAllowedDirectoriesError(error)
            ) {
              throw error
            }
            stat = await statRuntimePath(context, path, undefined, { allowOutsideWorkspace: true })
          }
          return {
            size: stat.size,
            mtime: stat.mtime,
            isDirectory: stat.isDirectory
          }
        })
    }),
    [cache, activeWorktreeId, worktreePath]
  )
}
