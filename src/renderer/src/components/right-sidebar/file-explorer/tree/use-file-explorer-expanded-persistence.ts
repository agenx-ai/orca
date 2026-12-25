import { useEffect, useState } from 'react'
import { useAppStore } from '@/store/index'
import { appStoreActions } from '@/store/actions'
import type { DirCache } from './file-explorer-types'
import {
  consumePendingExpandedDirs,
  getPendingExpandedDirs,
  hydratePendingExpandedDirs,
  isWorktreeExpandedDirsHydrated,
  planFileExplorerExpandedDirRestore,
  saveFileExplorerExpandedDirs
} from './file-explorer-expanded-persistence'
import { fileExplorerRefreshConcurrency } from '../watching/file-explorer-refresh-concurrency'

const getAppStoreState = () => useAppStore.getState()

/** Saves each workspace's expanded folders and restores them level by level as listings arrive. */
export function useFileExplorerExpandedPersistence({
  activeWorktreeId,
  visibleWorktreePath,
  displayRootPath,
  expanded,
  dirCache,
  loadingDirPaths
}: {
  activeWorktreeId: string | null
  /** Null while the explorer is hidden; listings, and so restores, only run while it shows. */
  visibleWorktreePath: string | null
  displayRootPath: string | null
  expanded: Set<string>
  dirCache: Record<string, DirCache>
  loadingDirPaths: ReadonlySet<string>
}): void {
  const setDirsExpanded = appStoreActions.setDirsExpanded
  const [hydration, setHydration] = useState(0)

  useEffect(() => {
    if (!activeWorktreeId || !visibleWorktreePath) {
      return
    }
    const current = getAppStoreState().expandedDirs[activeWorktreeId]
    if (hydratePendingExpandedDirs(activeWorktreeId, current)) {
      setHydration((count) => count + 1)
    }
  }, [activeWorktreeId, visibleWorktreePath])

  useEffect(() => {
    const pending = activeWorktreeId ? getPendingExpandedDirs(activeWorktreeId) : undefined
    const rootPath = displayRootPath ?? visibleWorktreePath
    if (!activeWorktreeId || !pending || !visibleWorktreePath || !rootPath) {
      return
    }
    // Each restored folder starts a listing; keep one level's fan-out within the refresh wave's limit.
    const concurrency = fileExplorerRefreshConcurrency(
      dirCache[rootPath]?.operationOwner ?? { kind: 'unresolved' }
    )
    const { expand, drop } = planFileExplorerExpandedDirRestore({
      pending,
      expanded,
      rootPath,
      dirCache,
      loadingDirPaths,
      maxExpand: Math.max(0, concurrency - loadingDirPaths.size)
    })
    consumePendingExpandedDirs(activeWorktreeId, [...expand, ...drop])
    if (expand.length > 0) {
      setDirsExpanded(activeWorktreeId, expand, true)
    }
  }, [
    activeWorktreeId,
    visibleWorktreePath,
    displayRootPath,
    expanded,
    dirCache,
    loadingDirPaths,
    hydration,
    setDirsExpanded
  ])

  useEffect(() => {
    if (!activeWorktreeId || !isWorktreeExpandedDirsHydrated(activeWorktreeId)) {
      return
    }
    // Saved folders the restore has not settled (waiting for a listing, or outside the shown root) stay saved.
    const pending = getPendingExpandedDirs(activeWorktreeId)
    saveFileExplorerExpandedDirs(activeWorktreeId, [...new Set([...expanded, ...(pending ?? [])])])
  }, [activeWorktreeId, expanded])
}
