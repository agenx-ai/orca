import { basename } from '@/lib/path'
import { normalizeRuntimePathForComparison } from '../../../../../../../../shared/file-access/cross-platform-path'
import type { GitBranchUpstream } from '../../../../../../../../shared/git/history/git-history-types'
import type { GitStatusEntry } from '../../../../../../../../shared/git/status/git-status-types'
import type { GitWorktreeListEntry } from '../../../../../../../../shared/git/worktrees/git-worktree-list-entry'
import type { Worktree } from '../../../../../../../../shared/worktree/types'
import type { ExecutionHostId } from '../../../../../../../../shared/execution-host/execution-host'
import { isExecutionHostAliasForWorktree } from '@/lib/workspace/ownership/worktree-execution-host-alias'
import { shortBranchName } from '../../repos/scm-repo-list'
import { branchTrackingCounts } from '../branches/branch-tree'

/** One checkout of the repository in the Worktrees view. */
export type WorktreeRow = {
  path: string
  name: string
  /** Short branch name; null when HEAD is detached. */
  branch: string | null
  head: string
  /** The worktree the view's repository is. */
  current: boolean
  main: boolean
  /** Orca's catalog id when the row comes from the project's worktrees; null when only Git lists it. */
  catalogId: string | null
  /** False when `path` is the repository's Git directory standing in for an unknown main checkout. */
  checkout: boolean
}

export type CatalogWorktree = Pick<
  Worktree,
  | 'id'
  | 'path'
  | 'displayName'
  | 'branch'
  | 'head'
  | 'isBare'
  | 'isMainWorktree'
  | 'hostId'
  | 'runtimeOwnerEnvironmentId'
>

/** The catalog rows of the copy on `hostId`: worktree ids repeat across hosts. */
export function worktreesOnHost<W extends Pick<Worktree, 'hostId' | 'runtimeOwnerEnvironmentId'>>(
  worktrees: readonly W[],
  hostId: ExecutionHostId
): W[] {
  return worktrees.filter((worktree) => isExecutionHostAliasForWorktree(hostId, worktree))
}

export function sameWorktreePath(left: string, right: string): boolean {
  return normalizeRuntimePathForComparison(left) === normalizeRuntimePathForComparison(right)
}

/** Current first, then the main checkout, then by name. */
function sortWorktreeRows(rows: WorktreeRow[]): WorktreeRow[] {
  return rows.sort(
    (left, right) =>
      Number(right.current) - Number(left.current) ||
      Number(right.main) - Number(left.main) ||
      left.name.localeCompare(right.name) ||
      left.path.localeCompare(right.path)
  )
}

/** Rows for an Orca-managed repository from its catalog worktrees; bare entries have no checkout. */
export function catalogWorktreeRows(
  worktrees: readonly CatalogWorktree[],
  currentId: string
): WorktreeRow[] {
  return sortWorktreeRows(
    worktrees
      .filter((worktree) => !worktree.isBare)
      .map((worktree) => ({
        path: worktree.path,
        name: worktree.displayName.trim() || basename(worktree.path),
        branch: shortBranchName(worktree.branch),
        head: worktree.head,
        current: worktree.id === currentId,
        main: worktree.isMainWorktree,
        catalogId: worktree.id,
        checkout: true
      }))
  )
}

/**
 * Rows for a repository listed by `git worktree list`. Asked from a linked worktree of a
 * `--separate-git-dir` repository, Git names the main entry by its admin directory: Git keeps no
 * record of the main checkout there. `parentPath` (the scanned parent checkout) stands in for it
 * when no entry already has that path; without it the row keeps the admin directory but is no
 * checkout. Older hosts do not flag the admin directory, so any unlisted parent stands in.
 */
export function gitWorktreeRows(
  entries: readonly GitWorktreeListEntry[],
  parentPath: string | null
): WorktreeRow[] {
  const mainFallback =
    parentPath && !entries.some((entry) => sameWorktreePath(entry.path, parentPath))
      ? parentPath
      : null
  const flagged = entries.some((entry) => entry.adminDir)
  return sortWorktreeRows(
    entries
      .filter((entry) => !entry.isBare)
      .map((entry) => {
        const standsIn = flagged
          ? entry.adminDir === true
          : entry.isMainWorktree && !entry.isCurrent
        const path = standsIn && mainFallback ? mainFallback : entry.path
        return {
          path,
          name: basename(path),
          branch: shortBranchName(entry.branch),
          head: entry.head,
          current: entry.isCurrent,
          main: entry.isMainWorktree,
          catalogId: null,
          checkout: !(entry.adminDir && !mainFallback)
        }
      })
  )
}

/**
 * `branch* ⇄ upstream  N↓ M↑`: the branch (short SHA when detached), `*` for uncommitted changes
 * (`?` when they could not be read), its upstream (`gone` words a deleted one), then tracking.
 */
export function worktreeRowDescription(
  row: Pick<WorktreeRow, 'branch' | 'head'>,
  upstream: GitBranchUpstream | undefined,
  dirty: boolean | null,
  gone: (upstream: string) => string
): string {
  const ref = row.branch ?? row.head.slice(0, 7)
  const head = ref ? `${ref}${dirty === null ? '?' : dirty ? '*' : ''}` : null
  const tracking =
    row.branch && upstream ? (upstream.gone ? gone(upstream.name) : `⇄ ${upstream.name}`) : null
  return [
    [head, tracking].filter(Boolean).join(' '),
    row.branch ? branchTrackingCounts(upstream) : null
  ]
    .filter(Boolean)
    .join('  ')
}

export type WorktreeChildKind = 'changes' | 'compare' | 'commits'

/**
 * What an expanded worktree lists, in GitLens order: its uncommitted changes when it has any, the
 * comparison of its branch (none when detached), then the commits from its HEAD.
 */
export function worktreeChildKinds(args: {
  changeCount: number
  compare: boolean
  commits: boolean
}): WorktreeChildKind[] {
  const kinds: WorktreeChildKind[] = []
  if (args.changeCount > 0) {
    kinds.push('changes')
  }
  if (args.compare) {
    kinds.push('compare')
  }
  if (args.commits) {
    kinds.push('commits')
  }
  return kinds
}

/**
 * One row per changed path, as GitLens lists uncommitted files against HEAD: a staged entry keeps
 * the HEAD side (a rename's old path, an addition) unless the working tree deleted the file since.
 * Line counts of one staging area do not describe both, so a merged row drops them.
 */
export function worktreeUncommittedFiles(entries: readonly GitStatusEntry[]): GitStatusEntry[] {
  const byPath = new Map<string, GitStatusEntry[]>()
  for (const entry of entries) {
    byPath.set(entry.path, [...(byPath.get(entry.path) ?? []), entry])
  }
  return [...byPath.values()]
    .map((group) => {
      if (group.length === 1) {
        return group[0]
      }
      const staged = group.find((entry) => entry.area === 'staged')
      const deleted = group.find((entry) => entry.area !== 'staged' && entry.status === 'deleted')
      const shown =
        deleted && staged?.status !== 'added'
          ? { ...deleted, oldPath: staged?.oldPath }
          : (staged ?? group[0])
      return { ...shown, added: undefined, removed: undefined }
    })
    .sort((left, right) => left.path.localeCompare(right.path))
}
