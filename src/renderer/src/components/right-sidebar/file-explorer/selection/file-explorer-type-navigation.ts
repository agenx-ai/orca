/** VS Code list type navigation: keys typed within this window extend the same prefix. */
export const FILE_EXPLORER_TYPE_NAVIGATION_TIMEOUT_MS = 800

export type FileExplorerTypeNavigationBuffer = { text: string; at: number }

export function isFileExplorerTypeNavigationKey(e: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
}): boolean {
  return !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1 && e.key !== ' '
}

export function appendFileExplorerTypeNavigationKey(
  buffer: FileExplorerTypeNavigationBuffer | null,
  key: string,
  now: number
): FileExplorerTypeNavigationBuffer {
  const fresh = !buffer || now - buffer.at > FILE_EXPLORER_TYPE_NAVIGATION_TIMEOUT_MS
  return { text: fresh ? key : buffer.text + key, at: now }
}

/**
 * Index of the next visible row whose label starts with the typed text (case-insensitive). A single key, or
 * the same key repeated, searches after the current row so repeats cycle through rows sharing that letter;
 * a longer prefix may stay on the current row.
 */
export function findFileExplorerTypeNavigationIndex({
  text,
  currentIndex,
  count,
  getLabel
}: {
  text: string
  currentIndex: number | null
  count: number
  getLabel: (index: number) => string | null
}): number | null {
  if (count === 0 || text.length === 0) {
    return null
  }
  const lower = text.toLocaleLowerCase()
  const repeated = [...lower].every((char) => char === lower[0])
  const prefix = repeated ? lower[0] : lower
  const start = currentIndex === null ? 0 : currentIndex + (repeated ? 1 : 0)
  for (let offset = 0; offset < count; offset += 1) {
    const index = (start + offset) % count
    if (getLabel(index)?.toLocaleLowerCase().startsWith(prefix)) {
      return index
    }
  }
  return null
}
