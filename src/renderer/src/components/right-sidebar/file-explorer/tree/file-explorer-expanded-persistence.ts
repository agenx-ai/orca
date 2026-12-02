import { dirname } from '@/lib/path'
import { isPathInsideOrEqual } from '../../../../../../shared/file-access/cross-platform-path'
import type { DirCache } from './file-explorer-types'

// Disclosure state is per-device cosmetics, so it lives in localStorage like the SCM Changes expansion.
const STORAGE_KEY = 'orca.fileExplorer.expandedDirs.v1'
const MAX_WORKSPACES = 200
const MAX_DIRS = 2000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readMap(): Record<string, unknown> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export function loadFileExplorerExpandedDirs(worktreeId: string): string[] {
  const dirs = readMap()[worktreeId]
  return Array.isArray(dirs) ? dirs.filter((dir): dir is string => typeof dir === 'string') : []
}

/** Most recently written workspaces survive the cap. */
export function saveFileExplorerExpandedDirs(worktreeId: string, dirs: readonly string[]): void {
  const map = readMap()
  delete map[worktreeId]
  const entries = Object.entries(map).slice(-(MAX_WORKSPACES - 1))
  if (dirs.length > 0) {
    entries.push([worktreeId, dirs.slice(-MAX_DIRS)])
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // Quota failures only lose disclosure state.
  }
}

/**
 * One level of a restore: saved folders whose parent is shown and listed expand when the listing still
 * has them and are dropped only when a complete, readable listing lacks them. Folders whose parent failed
 * to list wait for a later listing; folders outside the shown root wait for it to cover them; deeper
 * folders wait for their parent's turn. At most `maxExpand` uncached folders expand per pass, since each
 * one starts a listing.
 */
export function planFileExplorerExpandedDirRestore({
  pending,
  expanded,
  rootPath,
  dirCache,
  loadingDirPaths,
  maxExpand = Number.POSITIVE_INFINITY
}: {
  pending: ReadonlySet<string>
  expanded: ReadonlySet<string>
  rootPath: string
  dirCache: Record<string, DirCache>
  loadingDirPaths: ReadonlySet<string>
  maxExpand?: number
}): { expand: string[]; drop: string[] } {
  const expand: string[] = []
  const drop: string[] = []
  let budget = maxExpand
  for (const dir of pending) {
    if (!isPathInsideOrEqual(rootPath, dir) || dir === rootPath) {
      continue
    }
    const parent = dirname(dir)
    if (parent !== rootPath && !expanded.has(parent)) {
      if (!pending.has(parent)) {
        drop.push(dir)
      }
      continue
    }
    const listing = dirCache[parent]
    if (
      !listing ||
      loadingDirPaths.has(parent) ||
      listing.error !== undefined ||
      listing.operationOwner?.kind === 'unresolved'
    ) {
      continue
    }
    if (listing.children.some((child) => child.path === dir && child.isDirectory)) {
      if (dirCache[dir]) {
        expand.push(dir)
      } else if (budget > 0) {
        budget -= 1
        expand.push(dir)
      }
    } else if (!listing.more) {
      drop.push(dir)
    }
  }
  return { expand, drop }
}
