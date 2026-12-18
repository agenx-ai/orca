import type { DirCache, TreeNode } from './file-explorer-types'

type CollectFileExplorerRowsInput = {
  dirCache: Record<string, DirCache>
  expanded: ReadonlySet<string>
  rootPath: string
  shouldHideRow: (row: TreeNode) => boolean
}

/** Folders whose only visible child is a listed folder merge into one row, like VS Code explorer.compactFolders. */
export function getFileExplorerCompactChain(
  row: TreeNode,
  dirCache: Record<string, DirCache>,
  shouldHideRow: (row: TreeNode) => boolean
): TreeNode[] | null {
  if (!row.isDirectory || row.isSymlink) {
    return null
  }
  const chain = [row]
  let current = row
  for (;;) {
    const cached = dirCache[current.path]
    if (!cached || cached.error !== undefined || cached.more) {
      break
    }
    let only: TreeNode | null = null
    let visibleCount = 0
    for (const child of cached.children) {
      if (shouldHideRow(child)) {
        continue
      }
      visibleCount += 1
      only = child
      if (visibleCount > 1) {
        break
      }
    }
    if (visibleCount !== 1 || !only || !only.isDirectory || only.isSymlink) {
      break
    }
    chain.push(only)
    current = only
  }
  return chain.length > 1 ? chain : null
}

/** Flattens the displayed subtree; rows under a merged chain get their display depth, not their listed depth. */
export function collectFileExplorerRows({
  dirCache,
  expanded,
  rootPath,
  shouldHideRow
}: CollectFileExplorerRowsInput): { rows: TreeNode[]; rowsByPath: Map<string, TreeNode> } {
  const rows: TreeNode[] = []
  const rowsByPath = new Map<string, TreeNode>()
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
      const segments = getFileExplorerCompactChain(row, dirCache, shouldHideRow)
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
      if (visible.isDirectory && expanded.has(last.path)) {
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
