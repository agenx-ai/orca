import type { TreeNode } from './file-explorer-types'

export type FileExplorerRowProjection = {
  getVisibleCount: () => number
  getVisibleSlice: (startIndex: number, endIndex: number) => TreeNode[]
  getRowAtIndex: (index: number) => TreeNode | null
  getRowByPath: (path: string) => TreeNode | null
  getIndexByPath: (path: string) => number | null
  hasPath: (path: string) => boolean
  getOrderedPaths: () => string[]
  getRowsByPaths: (paths: Set<string>) => TreeNode[]
  countVisiblePaths: (paths: Set<string>) => number
  getCreateIndex: (parentPath: string, displayRootPath: string | null) => number
  getParentIndex: (index: number) => number | null
  getFirstChildIndex: (index: number) => number | null
}

export function createFileExplorerRowProjection(
  visibleFlatRows: TreeNode[]
): FileExplorerRowProjection {
  const rowsByPath = new Map<string, TreeNode>()

  for (const row of visibleFlatRows) {
    rowsByPath.set(row.path, row)
  }

  return createFileExplorerRowProjectionFromParts(visibleFlatRows, rowsByPath)
}

export function createFileExplorerRowProjectionFromParts(
  visibleFlatRows: TreeNode[],
  rowsByPath: ReadonlyMap<string, TreeNode>
): FileExplorerRowProjection {
  let indexByPath: Map<string, number> | null = null
  const getIndexByPathMap = (): Map<string, number> => {
    if (indexByPath !== null) {
      return indexByPath
    }

    // Defer path-to-index construction until reveal/create/selection; normal refresh needs only path lookup.
    const nextIndexByPath = new Map<string, number>()
    for (let index = 0; index < visibleFlatRows.length; index += 1) {
      const row = visibleFlatRows[index]
      // Every folder merged into a compact row resolves to that row, listed from the chain's first folder.
      for (const segment of row.compactSegments ?? []) {
        nextIndexByPath.set(segment.path, index)
      }
      nextIndexByPath.set(row.path, index)
    }
    indexByPath = nextIndexByPath
    return nextIndexByPath
  }

  const getRowAtIndex = (index: number): TreeNode | null => visibleFlatRows[index] ?? null
  const getRowByPath = (path: string): TreeNode | null => rowsByPath.get(path) ?? null
  const getIndexByPath = (path: string): number | null => getIndexByPathMap().get(path) ?? null

  return {
    getVisibleCount: () => visibleFlatRows.length,
    getVisibleSlice: (startIndex, endIndex) => visibleFlatRows.slice(startIndex, endIndex + 1),
    getRowAtIndex,
    getRowByPath,
    getIndexByPath,
    hasPath: (path) => rowsByPath.has(path),
    // Every compact segment counts, so ranges cross a compact row in tree order.
    getOrderedPaths: () => [...getIndexByPathMap().keys()],
    getRowsByPaths: (paths) =>
      getRowsByPathsInProjectionOrder(rowsByPath, getIndexByPathMap, paths),
    countVisiblePaths: (paths) => countVisiblePaths(rowsByPath, paths),
    // Keep the input beside its parent even when splitting a long expanded path.
    getCreateIndex: (parentPath, displayRootPath) =>
      parentPath === displayRootPath
        ? visibleFlatRows.length
        : (getIndexByPath(parentPath) ?? -1) + 1,
    getParentIndex: (index) => getParentIndex(visibleFlatRows, index),
    getFirstChildIndex: (index) => getFirstChildIndex(visibleFlatRows, index)
  }
}

function getParentIndex(visibleFlatRows: readonly TreeNode[], index: number): number | null {
  const current = visibleFlatRows[index]
  if (!current) {
    return null
  }
  if (current.depth <= 0) {
    return null
  }
  for (let i = index - 1; i >= 0; i -= 1) {
    const node = visibleFlatRows[i]
    if (node && node.depth < current.depth) {
      return i
    }
  }
  return null
}

function getFirstChildIndex(visibleFlatRows: readonly TreeNode[], index: number): number | null {
  const current = visibleFlatRows[index]
  if (!current || !current.isDirectory) {
    return null
  }
  const next = visibleFlatRows[index + 1]
  if (next && next.depth > current.depth) {
    return index + 1
  }
  return null
}

function getRowsByPathsInProjectionOrder(
  rowsByPath: ReadonlyMap<string, TreeNode>,
  getIndexByPathMap: () => ReadonlyMap<string, number>,
  paths: Set<string>
): TreeNode[] {
  if (paths.size === 0) {
    return []
  }
  if (paths.size === 1) {
    const path = paths.values().next().value
    const row = path ? rowsByPath.get(path) : null
    return row ? [row] : []
  }

  const visible: { index: number; row: TreeNode }[] = []
  const indexByPath = getIndexByPathMap()
  for (const path of paths) {
    const index = indexByPath.get(path)
    const row = rowsByPath.get(path)
    if (index !== undefined && row) {
      visible.push({ index, row })
    }
  }

  // Segments of one compact row share an index; an ancestor's path is always the shorter one.
  visible.sort((a, b) => a.index - b.index || a.row.path.length - b.row.path.length)
  return visible.map(({ row }) => row)
}

function countVisiblePaths(rowsByPath: ReadonlyMap<string, TreeNode>, paths: Set<string>): number {
  if (paths.size <= 1) {
    return paths.size
  }

  let count = 0
  for (const path of paths) {
    if (rowsByPath.has(path)) {
      count += 1
    }
  }
  return count
}
