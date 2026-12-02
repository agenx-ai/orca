import { useEffect, useState } from 'react'
import { useAppStore } from '@/store/index'
import type { DirCache } from './file-explorer-types'
import {
  loadFileExplorerExpandedDirs,
  planFileExplorerExpandedDirRestore,
  saveFileExplorerExpandedDirs
} from './file-explorer-expanded-persistence'
import { fileExplorerRefreshConcurrency } from '../watching/file-explorer-refresh-concurrency'

// Per app session: a workspace restores its saved folders once, the first time the explorer shows it.
const hydratedWorktrees = new Set<string>()
const pendingByWorktree = new Map<string, Set<string>>()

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
  const setDirsExpanded = useAppStore((s) => s.setDirsExpanded)
  const [hydration, setHydration] = useState(0)

  useEffect(() => {
    if (!activeWorktreeId || !visibleWorktreePath || hydratedWorktrees.has(activeWorktreeId)) {
      return
    }
    hydratedWorktrees.add(activeWorktreeId)
    const current = useAppStore.getState().expandedDirs[activeWorktreeId]
    const pending = loadFileExplorerExpandedDirs(activeWorktreeId).filter(
      (dir) => !current?.has(dir)
    )
    if (pending.length > 0) {
      pendingByWorktree.set(activeWorktreeId, new Set(pending))
      setHydration((count) => count + 1)
    }
  }, [activeWorktreeId, visibleWorktreePath])

  useEffect(() => {
    const pending = activeWorktreeId ? pendingByWorktree.get(activeWorktreeId) : undefined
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
    for (const dir of [...expand, ...drop]) {
      pending.delete(dir)
    }
    if (pending.size === 0) {
      pendingByWorktree.delete(activeWorktreeId)
    }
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
    if (!activeWorktreeId || !hydratedWorktrees.has(activeWorktreeId)) {
      return
    }
    // Saved folders the restore has not settled (waiting for a listing, or outside the shown root) stay saved.
    const pending = pendingByWorktree.get(activeWorktreeId)
    saveFileExplorerExpandedDirs(activeWorktreeId, [...new Set([...expanded, ...(pending ?? [])])])
  }, [activeWorktreeId, expanded])
}
