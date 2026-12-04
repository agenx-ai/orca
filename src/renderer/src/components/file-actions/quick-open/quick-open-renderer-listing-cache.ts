export type CachedQuickOpenRendererListing = {
  files: string[]
  truncated: boolean
  recentError?: string
}

const MAX_CACHED_WORKTREES = 16
const listingCache = new Map<string, CachedQuickOpenRendererListing>()

export function getCachedQuickOpenListing(key: string): CachedQuickOpenRendererListing | null {
  return listingCache.get(key) ?? null
}

export function setCachedQuickOpenListing(
  key: string,
  listing: CachedQuickOpenRendererListing
): void {
  if (!key) {
    return
  }
  listingCache.delete(key)
  listingCache.set(key, listing)
  while (listingCache.size > MAX_CACHED_WORKTREES) {
    const oldest = listingCache.keys().next().value
    if (!oldest) {
      break
    }
    listingCache.delete(oldest)
  }
}

export function clearQuickOpenRendererListingCache(): void {
  listingCache.clear()
}
