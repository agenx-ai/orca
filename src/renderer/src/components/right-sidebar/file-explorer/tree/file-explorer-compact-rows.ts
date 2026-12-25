import type { DirCache, TreeNode } from './file-explorer-types'

type CollectFileExplorerRowsInput = {
  dirCache: Record<string, DirCache>
  expanded: ReadonlySet<string>
  rootPath: string
  shouldHideRow: (row: TreeNode) => boolean
  compactFolders?: boolean
  /** The folder being renamed or created in: it gets a row of its own instead of joining a chain. */
  editingPath?: string
}

/** The listed folder that is the only visible child of `dir`, if any. */
function getOnlyVisibleChildFolder(
  dir: TreeNode,
  dirCache: Record<string, DirCache>,
  shouldHideRow: (row: TreeNode) => boolean
): TreeNode | null {
  const cached = dirCache[dir.path]
  if (!dir.isDirectory || dir.isSymlink || !cached || cached.error !== undefined || cached.more) {
    return null
  }
  let only: TreeNode | null = null
  for (const child of cached.children) {
    if (shouldHideRow(child)) {
      continue
    }
    if (only) {
      return null
    }
    only = child
  }
  return only?.isDirectory && !only.isSymlink ? only : null
}

/** Folders whose only visible child is a listed folder merge into one row, like VS Code explorer.compactFolders. */
export function getFileExplorerCompactChain(
  row: TreeNode,
  dirCache: Record<string, DirCache>,
  shouldHideRow: (row: TreeNode) => boolean,
  editingPath?: string
): TreeNode[] | null {
  if (row.path === editingPath) {
    return null
  }
  const chain = [row]
  let next = getOnlyVisibleChildFolder(row, dirCache, shouldHideRow)
  while (next && next.path !== editingPath) {
    chain.push(next)
    next = getOnlyVisibleChildFolder(next, dirCache, shouldHideRow)
  }
  return chain.length > 1 ? chain : null
}

/** Flattens the displayed subtree; rows under a merged chain get their display depth, not their listed depth. */
export function collectFileExplorerRows({
  dirCache,
  expanded,
  rootPath,
  shouldHideRow,
  compactFolders = true,
  editingPath
}: CollectFileExplorerRowsInput): { rows: TreeNode[]; rowsByPath: Map<string, TreeNode> } {
  const rows: TreeNode[] = []
  const rowsByPath = new Map<string, TreeNode>()
  // Splitting a collapsed chain must not hide the folder being edited.
  const holdsSplitEditingFolder = (dir: TreeNode): boolean =>
    compactFolders &&
    editingPath !== undefined &&
    getOnlyVisibleChildFolder(dir, dirCache, shouldHideRow)?.path === editingPath
  const visitChildren = (parentPath: string, depth: number | null): void => {
    const cached = dirCache[parentPath]
    if (!cached?.children) {
      return
    }
    for (const row of cached.children) {
      if (shouldHideRow(row)) {
        continue
      }
      const displayDepth = depth ?? row.depth
      const segments = compactFolders
        ? getFileExplorerCompactChain(row, dirCache, shouldHideRow, editingPath)
        : null
      const last = segments?.at(-1) ?? row
      const visible =
        segments !== null
          ? { ...last, depth: displayDepth, compactSegments: segments }
          : displayDepth === row.depth
            ? row
            : { ...row, depth: displayDepth }
      rows.push(visible)
      rowsByPath.set(visible.path, visible)
      if (segments) {
        for (const segment of segments.slice(0, -1)) {
          rowsByPath.set(segment.path, {
            ...segment,
            depth: displayDepth,
            compactSegments: segments
          })
        }
      }
      if (visible.isDirectory && (expanded.has(last.path) || holdsSplitEditingFolder(last))) {
        visitChildren(last.path, segments !== null || depth !== null ? displayDepth + 1 : null)
      }
    }
  }
  visitChildren(rootPath, null)
  return { rows, rowsByPath }
}

/** Row label used for display and type-to-navigate: `a/b/c` for a merged chain. */
export function getFileExplorerRowLabel(node: TreeNode): string {
  return node.compactSegments
    ? node.compactSegments.map((segment) => segment.name).join('/')
    : node.name
}
