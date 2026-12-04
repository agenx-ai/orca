/** One `git worktree list` registration of a repository, as listed for any repo (nested ones too). */
export type GitWorktreeListEntry = {
  path: string
  /** HEAD commit OID; empty for a bare entry. */
  head: string
  /** Full ref (`refs/heads/…`); null when detached or bare. */
  branch: string | null
  detached: boolean
  isBare: boolean
  isMainWorktree: boolean
  locked: boolean
  lockReason?: string
  prunable: boolean
  prunableReason?: string
  /** The worktree the request was made from. */
  isCurrent: boolean
  /**
   * `path` is the repository's Git directory, not a checkout: Git keeps no record of a
   * `--separate-git-dir` repo's main checkout. Older hosts omit it.
   */
  adminDir?: true
}
