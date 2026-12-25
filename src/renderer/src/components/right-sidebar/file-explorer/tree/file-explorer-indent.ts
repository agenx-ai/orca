export function fileExplorerIndent(depth: number): string {
  return `${8 + depth * 8}px`
}

/** Under the chevron of the ancestor at `level`: its row padding plus half the 12px chevron. */
export function fileExplorerIndentGuideLeft(level: number): string {
  return `${14 + level * 8}px`
}
