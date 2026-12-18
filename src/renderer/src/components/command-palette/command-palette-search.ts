import { defaultFilter } from 'cmdk'

/** Strips VS Code's leading `>` command-mode prefix before matching commands. */
export function normalizeCommandPaletteSearch(query: string): string {
  return query.startsWith('>') ? query.slice(1).trimStart() : query
}

/** cmdk filter that ignores a leading `>` prefix so switching from Quick Open preserves it. */
export function filterCommandPaletteItem(
  value: string,
  search: string,
  keywords?: string[]
): number {
  const normalized = normalizeCommandPaletteSearch(search)
  if (!normalized) {
    return 1
  }
  return defaultFilter(value, normalized, keywords)
}
