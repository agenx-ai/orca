import type { GitUserIdentity } from '../git-user-identity'
export type GitHistoryGraphColorId =
  | 'git-graph-ref'
  | 'git-graph-remote-ref'
  | 'git-graph-base-ref'
  | 'git-graph-lane-1'
  | 'git-graph-lane-2'
  | 'git-graph-lane-3'
  | 'git-graph-lane-4'
  | 'git-graph-lane-5'

export const GIT_HISTORY_REF_COLOR: GitHistoryGraphColorId = 'git-graph-ref'
export const GIT_HISTORY_REMOTE_REF_COLOR: GitHistoryGraphColorId = 'git-graph-remote-ref'
export const GIT_HISTORY_BASE_REF_COLOR: GitHistoryGraphColorId = 'git-graph-base-ref'

export const GIT_HISTORY_LANE_COLORS: readonly GitHistoryGraphColorId[] = [
  'git-graph-lane-1',
  'git-graph-lane-2',
  'git-graph-lane-3',
  'git-graph-lane-4',
  'git-graph-lane-5'
]

export const GIT_HISTORY_DEFAULT_LIMIT = 50
export const GIT_HISTORY_MAX_LIMIT = 200
/** `follow` reads at most this many of the file's newest commits; older ones are not listed. */
export const GIT_HISTORY_FOLLOW_MAX_COMMITS = 1000

export type GitHistoryRefCategory = 'branches' | 'remote branches' | 'tags' | 'commits'

export type GitBranchUpstream = {
  name: string
  ahead: number
  behind: number
  /** The configured upstream no longer exists. */
  gone?: boolean
  /** The configured remote (`.` for a local upstream); absent from older hosts. */
  remote?: string
  /** The upstream's ref on `remote`, e.g. `refs/heads/feature/x`; sent with `remote`. */
  remoteRef?: string
}

export type GitHistoryItemRef = {
  id: string
  name: string
  revision?: string
  category?: GitHistoryRefCategory
  worktreePath?: string
  description?: string
  color?: GitHistoryGraphColorId
  /** Branch rows only; absent when the host does not report tracking. */
  upstream?: GitBranchUpstream
  /** Committer time (ms) of the commit a branch ref points at, from git.refs; older hosts omit it. */
  committedAt?: number
}

export type GitHistoryItemStatistics = {
  files: number
  insertions: number
  deletions: number
}

export type GitHistoryItem = {
  id: string
  parentIds: string[]
  subject: string
  message: string
  displayId?: string
  author?: string
  authorEmail?: string
  /** Epoch milliseconds (git %at seconds × 1000). */
  timestamp?: number
  /** Epoch milliseconds (git %ct seconds × 1000). */
  committerTimestamp?: number
  statistics?: GitHistoryItemStatistics
  references?: GitHistoryItemRef[]
  /** Set only for branch-only pages: whether the upstream already has this commit. */
  pushed?: boolean
}

export type GitHistoryRefs = 'head' | 'all' | string[]

export type GitHistoryOptions = {
  refs?: GitHistoryRefs
  historyToken?: string
  limit?: number
  baseRef?: string | null
  /** With a single commit OID in refs and baseRef also an OID, read that fixed range.
   * Otherwise list commits on HEAD that baseRef lacks, with statistics and pushed state. */
  branchOnly?: boolean
  /** With branchOnly: list the commits only; `branch` names the base without range counts. */
  branchListOnly?: boolean
  /** With branchOnly and baseRef: limit to commits on the ancestry path from baseRef to the tip. */
  ancestryPath?: boolean
  skip?: number
  /** Repo-relative '/'-separated file path: only commits touching it (file history). */
  path?: string
  /**
   * With `path`: continue the file's history across renames (`git log --follow`). Covers only the
   * newest GIT_HISTORY_FOLLOW_MAX_COMMITS commits touching the file (before `author` filtering);
   * pages past them come back empty with `hasMore: false`. Rename tracking can be incomplete from
   * several starting points (`refs: 'all'` or an array), so File History should use `refs: 'head'`.
   */
  follow?: boolean
  /** Case-sensitive literal substring of the mailmapped author `Name <email>`. */
  author?: string
  /** With `author`: the whole mailmapped `Name <email>` must equal it, not just contain it. */
  authorExact?: boolean
}

export type GitHistoryBranchRange = {
  baseRef: GitHistoryItemRef
  /** Commits on HEAD that the base lacks. */
  ahead: number
  /** Commits on the base that HEAD lacks. */
  behind: number
  /** Commits among `ahead` that the upstream lacks; all of them when there is no upstream. */
  unpushed: number
}

/** A branchListOnly page's range: the base it cut at, without the counts it skipped. */
export type GitHistoryBranchBase = Pick<GitHistoryBranchRange, 'baseRef'>

export type GitHistoryResult = {
  currentUser?: GitUserIdentity
  refs?: GitHistoryRefs
  resolvedRefs?: string[]
  historyToken?: string
  historyChanged?: boolean
  items: GitHistoryItem[]
  currentRef?: GitHistoryItemRef
  remoteRef?: GitHistoryItemRef
  baseRef?: GitHistoryItemRef
  mergeBase?: string
  /** Every best common ancestor with the upstream (criss-cross merges have several); older hosts omit it. */
  mergeBases?: string[]
  hasIncomingChanges: boolean
  hasOutgoingChanges: boolean
  hasMore: boolean
  limit: number
  /** Present only when the page honoured branchOnly; older hosts omit it. */
  branch?: GitHistoryBranchRange | GitHistoryBranchBase
  /** Echoes a requested skip so clients can tell paging hosts from older ones. */
  skip?: number
}

export type GitHistoryExecutor = (
  args: string[],
  cwd: string,
  stdin?: string
) => Promise<{ stdout: string; stderr?: string }>
