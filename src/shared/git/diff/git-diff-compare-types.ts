import type { GitBranchChangeStatus, GitFileStatus } from '../status/git-status-types'
import type { LargeDiffRenderLimit } from '../../source-control/diff/large-diff-render-limit'

// Mobile consumes git-status-types.ts directly to avoid this desktop aggregate.

export type GitBranchChangeEntry = {
  path: string
  status: GitBranchChangeStatus
  oldPath?: string
  added?: number
  removed?: number
}

export type GitBranchCompareSummary = {
  baseRef: string
  baseOid: string | null
  compareRef: string
  headOid: string | null
  mergeBase: string | null
  changedFiles: number
  commitsAhead?: number
  commitsBehind?: number
  status: 'ready' | 'invalid-base' | 'unborn-head' | 'no-merge-base' | 'loading' | 'error'
  errorMessage?: string
}

export type GitBranchCompareResult = {
  summary: GitBranchCompareSummary
  entries: GitBranchChangeEntry[]
}

export type GitCommitCompareSummary = {
  commitOid: string
  parentOid: string | null
  compareRef: string
  baseRef: string
  changedFiles: number
  status: 'ready' | 'invalid-commit' | 'error'
  errorMessage?: string
}

export type GitCommitCompareResult = {
  summary: GitCommitCompareSummary
  entries: GitBranchChangeEntry[]
}

/** One file that differs between a commit and the working tree; `untracked` as in Changes. */
export type GitRefWorkingTreeChangeEntry = {
  path: string
  status: GitFileStatus
  oldPath?: string
  /** Numstat lines; absent for untracked and binary files. */
  added?: number
  removed?: number
}

/** `commitOid` is the ref resolved when listed; read each file's left side at it. */
export type GitRefWorkingTreeChanges = {
  commitOid: string
  entries: GitRefWorkingTreeChangeEntry[]
  /** Set by a remote host, with no entries, when the list would pass its reply budget. */
  tooLarge?: { entryCount: number }
}

export type GitDiffTextResult = {
  kind: 'text'
  originalContent: string
  modifiedContent: string
  originalIsBinary: false
  modifiedIsBinary: false
  /** The writer's UTF-8 baseline for a modified side displayed in another encoding. */
  modifiedUtf8DiskSignature?: string
  modifiedFromCommit?: true
  largeDiffRenderLimit?: LargeDiffRenderLimit
  /** True only for a proven absent original side — distinct from an empty tracked file or failed read. */
  originalMissing?: boolean
  /** Checkout conversion (`cat-file --filters`) failed on the original side, so it is display-only. */
  originalConversionFailed?: boolean
}

export type GitDiffBinaryResult = {
  kind: 'binary'
  originalContent: string
  modifiedContent: string
  /** Legacy flag used by the renderer for any binary format it can preview, including PDFs. */
  isImage?: boolean
  /** MIME type for binary preview rendering, e.g. "image/png" or "application/pdf" */
  mimeType?: string
  /** True only for a proven deletion — distinct from an empty modified side caused by a read failure or size cap. */
  modifiedDeleted?: boolean
  /** A side passed the 10 MiB read cap: too large to diff, not necessarily binary. Older clients show it as binary. */
  tooLarge?: boolean
  /** Set by a remote client, never the host: the host refused the diff as too large to send over the connection. */
  tooLargeForConnection?: boolean
} & (
  | { originalIsBinary: true; modifiedIsBinary: boolean }
  | { originalIsBinary: boolean; modifiedIsBinary: true }
)

export type GitDiffResult = GitDiffTextResult | GitDiffBinaryResult

/** `workingTreeEditable`: the right side is an existing regular text file the editor may save. */
export type GitRefWorkingTreeDiffResult = GitDiffResult & { workingTreeEditable: boolean }
