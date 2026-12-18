import type { FolderBranchCommitsState } from './folder-repo-branch-data'

// Eight repositories, each with a Branches, a Remotes and a Worktrees entry.
const MAX_CACHED_ENTRIES = 24

/**
 * One view's branch pages for one repository. `repoKey` is the ScmRepo key (execution host and
 * repository), so a copy of the same worktree id on another host keeps its own pages.
 */
export type FolderBranchCacheKey = {
  repoKey: string
  worktreeId: string
  /** Branches, Remotes and Worktrees expand different refs and keep separate pages. */
  view: string
}

type FolderBranchCacheEntry = {
  repoKey: string
  worktreeId: string
  commits: Record<string, FolderBranchCommitsState>
  expanded: Set<string>
  /** HEAD the cached pages were loaded at, so a checkout made while away invalidates them. */
  headOid: string | null
}

const cache = new Map<string, FolderBranchCacheEntry>()

function cacheId(key: FolderBranchCacheKey): string {
  return `${key.repoKey}\0${key.view}`
}

function ensureEntry(key: FolderBranchCacheKey): FolderBranchCacheEntry {
  const id = cacheId(key)
  const existing = cache.get(id)
  if (existing) {
    return existing
  }
  const entry: FolderBranchCacheEntry = {
    repoKey: key.repoKey,
    worktreeId: key.worktreeId,
    commits: {},
    expanded: new Set(),
    headOid: null
  }
  cache.set(id, entry)
  const oldest = cache.keys().next().value
  if (cache.size > MAX_CACHED_ENTRIES && oldest !== undefined) {
    cache.delete(oldest)
  }
  return entry
}

/** Keeps the repo the user just visited last in line for eviction. */
export function readFolderBranchCache(key: FolderBranchCacheKey): FolderBranchCacheEntry | null {
  const id = cacheId(key)
  const entry = cache.get(id)
  if (!entry) {
    return null
  }
  cache.delete(id)
  cache.set(id, entry)
  return entry
}

/** Only settled pages are worth restoring; loading and error states refetch on mount. */
export function writeFolderBranchCommits(
  key: FolderBranchCacheKey,
  commits: Record<string, FolderBranchCommitsState>,
  headOid: string | null
): void {
  const entry = ensureEntry(key)
  entry.commits = Object.fromEntries(
    Object.entries(commits).flatMap(([branchId, state]) =>
      state.status === 'ready' ? [[branchId, { status: 'ready', result: state.result }]] : []
    )
  )
  entry.headOid = headOid
}

export function writeFolderBranchExpanded(
  key: FolderBranchCacheKey,
  expanded: ReadonlySet<string>
): void {
  ensureEntry(key).expanded = new Set(expanded)
}

// Branches each repository's view has expanded on its own; kept apart from the page LRU, so a
// branch the user folded stays folded after its pages were evicted.
const autoExpanded = new Map<string, Set<string>>()

/** True the first time `branchId` is current in this repository and view: it starts expanded. */
export function claimFolderBranchCurrentExpansion(
  key: FolderBranchCacheKey,
  branchId: string
): boolean {
  const id = cacheId(key)
  const claimed = autoExpanded.get(id) ?? new Set<string>()
  autoExpanded.set(id, claimed)
  if (claimed.has(branchId)) {
    return false
  }
  claimed.add(branchId)
  return true
}

export function clearFolderBranchCommits(key: FolderBranchCacheKey): void {
  const entry = cache.get(cacheId(key))
  if (entry) {
    entry.commits = {}
  }
}

/** Drops every view's pages of the repos whose `field` matches, on any host. */
export function clearFolderBranchCommitsWhere(
  field: 'worktreeId' | 'repoKey',
  value: string
): void {
  for (const entry of cache.values()) {
    if (entry[field] === value) {
      entry.commits = {}
    }
  }
}
