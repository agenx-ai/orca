import type { GitUserIdentity } from '../git-user-identity'

export type GitBlameCommit = {
  oid: string
  author: string
  authorEmail: string
  /** Unix epoch milliseconds. */
  authorTime: number
  summary: string
}

export type GitBlameRangeOrigin = {
  originalStartLine: number
  originalPath: string
  previous?: { oid: string; path: string }
}

export type GitCommitLineDiffInput = { oid: string; path: string; originalLine: number }

/** Null when the requested line has no diff at this revision. Missing sides are null, not empty. */
export type GitCommitLineDiffResult = {
  previousOid: string | null
  oldLine: string | null
  newLine: string
} | null

export type GitBlameWorkingTree = {
  /** Omitted when the caller did not request working-tree attribution, or the host predates it. */
  workingTreeState?: 'working' | 'conflict'
  /** Index blob, only when the index has a staged version different from HEAD. */
  indexText?: string
  worktreeMtime?: number
}

/**
 * Blame of a file as committed at `headOid`. `ranges` is flat triples of
 * `[startLine (1-based), lineCount, commitIndex]`, sorted by start line.
 */
export type GitBlameResult = GitBlameWorkingTree & {
  /** Null when there is no configured identity; absent on older hosts. */
  currentUser?: GitUserIdentity | null
} & (
    | {
        kind: 'ready'
        /** HEAD's oid, marked when the repo is shallow; echoed back as `knownHeadOid`. */
        headOid: string
        commits: GitBlameCommit[]
        ranges: number[]
        /** One origin per range triple; absent on older hosts. */
        origins?: GitBlameRangeOrigin[]
        /** The HEAD blob, the baseline unsaved and uncommitted edits are mapped against. */
        headText: string
      }
    /** `unchanged`: HEAD still matches `knownHeadOid`, so the committed baseline is not resent. */
    | { kind: 'untracked' | 'too-large' | 'unavailable' | 'unchanged' }
  )
