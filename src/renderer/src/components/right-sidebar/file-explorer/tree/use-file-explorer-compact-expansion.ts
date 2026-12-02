import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useAppStore } from '@/store/index'
import type { FileExplorerRowProjection } from './file-explorer-row-projection'

/** Paths to expand so a compact row opened at its first folder opens along its whole chain. */
export function getCompactChainPathsToExpand(
  rowProjection: FileExplorerRowProjection,
  expanded: ReadonlySet<string>
): string[] {
  const paths: string[] = []
  const count = rowProjection.getVisibleCount()
  for (let index = 0; index < count; index += 1) {
    const segments = rowProjection.getRowAtIndex(index)?.compactSegments
    if (!segments || !expanded.has(segments[0].path)) {
      continue
    }
    for (const segment of segments) {
      if (!expanded.has(segment.path)) {
        paths.push(segment.path)
      }
    }
  }
  return paths
}

/** A compact row expands and collapses as one: its expansion is its last folder's, toggling sets every segment. */
export function useFileExplorerCompactExpansion(
  activeWorktreeId: string | null,
  rowProjection: FileExplorerRowProjection,
  expanded: ReadonlySet<string>,
  /** Name-filter results expand outside the saved state and have no compact rows. */
  nameFilterToggleDir: ((worktreeId: string, dirPath: string) => void) | null
): (worktreeId: string, dirPath: string) => void {
  const setDirsExpanded = useAppStore((s) => s.setDirsExpanded)
  const storeToggleDir = useAppStore((s) => s.toggleDir)
  const toggleDir = nameFilterToggleDir ?? storeToggleDir
  const enabled = nameFilterToggleDir === null
  const rowProjectionRef = useRef(rowProjection)
  useLayoutEffect(() => {
    rowProjectionRef.current = rowProjection
  }, [rowProjection])

  // Expanding a folder lists it; when that reveals a single-folder chain, list the next level too.
  useEffect(() => {
    if (!enabled || !activeWorktreeId) {
      return
    }
    const paths = getCompactChainPathsToExpand(rowProjection, expanded)
    if (paths.length > 0) {
      setDirsExpanded(activeWorktreeId, paths, true)
    }
  }, [activeWorktreeId, enabled, expanded, rowProjection, setDirsExpanded])

  return useCallback(
    (worktreeId: string, dirPath: string) => {
      const segments = rowProjectionRef.current.getRowByPath(dirPath)?.compactSegments
      if (!segments) {
        toggleDir(worktreeId, dirPath)
        return
      }
      const lastPath = segments.at(-1)?.path ?? dirPath
      const isExpanded = useAppStore.getState().expandedDirs[worktreeId]?.has(lastPath) === true
      setDirsExpanded(
        worktreeId,
        segments.map((segment) => segment.path),
        !isExpanded
      )
    },
    [setDirsExpanded, toggleDir]
  )
}
