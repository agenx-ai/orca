import type { FileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'

/**
 * The row whose children carry the highlighted guide, as in VS Code: the selected row itself when it is an
 * expanded folder with visible children, otherwise its parent row.
 */
export function getActiveIndentGuideOwner(
  rowProjection: FileExplorerRowProjection,
  activePath: string | null,
  expanded: ReadonlySet<string>
): TreeNode | null {
  if (!activePath) {
    return null
  }
  const index = rowProjection.getIndexByPath(activePath)
  if (index === null) {
    return null
  }
  const row = rowProjection.getRowAtIndex(index)
  if (
    row?.isDirectory &&
    expanded.has(row.path) &&
    rowProjection.getFirstChildIndex(index) !== null
  ) {
    return row
  }
  const parentIndex = rowProjection.getParentIndex(index)
  return parentIndex === null ? null : rowProjection.getRowAtIndex(parentIndex)
}
