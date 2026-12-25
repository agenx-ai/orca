/** VS Code workbench.tree.stickyScrollMaxItemCount default. */
export const FILE_EXPLORER_STICKY_MAX_ROWS = 5

/**
 * Rows pinned at the top while scrolling (VS Code workbench.tree.enableStickyScroll): the ancestors of the
 * first row the pinned rows leave uncovered, kept only while each ancestor's own row is scrolled past its slot.
 */
export function getFileExplorerStickyRowIndexes({
  scrollOffset,
  rowHeight,
  rowIndexAtOffset,
  rowStart,
  getParentIndex,
  maxRows = FILE_EXPLORER_STICKY_MAX_ROWS
}: {
  scrollOffset: number
  rowHeight: number
  rowIndexAtOffset: (offset: number) => number | null
  rowStart: (index: number) => number
  getParentIndex: (index: number) => number | null
  maxRows?: number
}): number[] {
  if (rowHeight <= 0 || scrollOffset <= 0) {
    return []
  }
  let stack: number[] = []
  for (let count = 1; count <= maxRows; count += 1) {
    const index = rowIndexAtOffset(scrollOffset + count * rowHeight)
    if (index === null) {
      break
    }
    const ancestors: number[] = []
    for (let parent = getParentIndex(index); parent !== null; parent = getParentIndex(parent)) {
      ancestors.unshift(parent)
    }
    if (ancestors.length < count) {
      break
    }
    stack = ancestors.slice(0, count)
  }
  const pinned: number[] = []
  for (const [slot, index] of stack.entries()) {
    if (rowStart(index) >= scrollOffset + slot * rowHeight) {
      break
    }
    pinned.push(index)
  }
  return pinned
}
