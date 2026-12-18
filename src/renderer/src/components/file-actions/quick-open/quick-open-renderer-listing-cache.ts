export type CachedQuickOpenRendererListing = {
  files: string[]
  truncated: boolean
  recentError?: string
}

/** Files settled for one request key; local listings key without the query, so they answer every query. */
export type RuntimeFileListing = CachedQuickOpenRendererListing & {
  requestKey: string
  listingKey: string
}

export const NO_LISTING: RuntimeFileListing = {
  requestKey: '',
  listingKey: '',
  files: [],
  truncated: false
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

export function resolveQuickOpenListing({
  cachedListing,
  listing,
  listingKey,
  requestKey,
  canRetainForKey,
  useCachedListing
}: {
  cachedListing: CachedQuickOpenRendererListing | null
  listing: RuntimeFileListing
  listingKey: string
  requestKey: string
  canRetainForKey: boolean
  useCachedListing: boolean
}): { currentListing: RuntimeFileListing; hasRetainedListing: boolean } {
  const hasPreviousListing = listing.listingKey === listingKey && listing.requestKey !== ''
  const hasRetainedListing = canRetainForKey && (hasPreviousListing || cachedListing !== null)
  const currentListing =
    listing.requestKey === requestKey
      ? listing
      : canRetainForKey && hasPreviousListing
        ? listing
        : (canRetainForKey || useCachedListing) && cachedListing !== null
          ? { requestKey: '', listingKey, ...cachedListing }
          : NO_LISTING
  return { currentListing, hasRetainedListing }
}
