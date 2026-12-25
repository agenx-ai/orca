// Share nonplain editor views with runtime layout records and renderer open files.

import type {
  GitBranchChangeEntry,
  GitBranchCompareSummary,
  GitCommitCompareSummary,
  GitRefWorkingTreeChangeEntry
} from '../../git/diff/git-diff-compare-types'
import type {
  GitConflictKind,
  GitConflictResolutionStatus,
  GitConflictStatusSource,
  GitStatusEntry
} from '../../git/status/git-status-types'
import type { GitLabProjectRef } from '../../gitlab/gitlab-types'
import type { PRCheckDetail, PRCheckRunDetails } from '../../github/checks/check-types'
import type { GitHubRepositoryIdentity } from '../../github/repositories/repository-identity'
import type { ExecutionHostId } from '../../execution-host/execution-host'
import type { HostAuthority } from '../../execution-host/host-authority'
import type { RuntimeClientTarget } from '../../remote-runtime/host-catalog/runtime-client-target'

export type WorktreeOperationGenerationSnapshot = {
  route: { executionHostId: ExecutionHostId | null; runtimeEnvironmentId: string | null }
  authority?: HostAuthority
  runtimeConnectionGeneration: number | null
  runtimePairingRevision: number | undefined
  runtimeSshGeneration: number | null
  nestedSshGeneration: number | null
  directSshGeneration: number | null
}

export type EditorFileOperationProvenance = {
  generation: WorktreeOperationGenerationSnapshot
  ownershipProjection: 'explicit' | 'qualified' | 'legacy'
  childRepo?: { id: string; path: string }
  expectedSshConnectionGeneration?: number
}

/** Each side names a working file, independently of the comparison tab and its peer. */
export type FileComparisonSide = {
  filePath: string
  relativePath: string
  worktreeId: string
  language: string
  runtimeEnvironmentId: string | null
  operationProvenance: EditorFileOperationProvenance
}

export type FileComparison = { left: FileComparisonSide; right: FileComparisonSide }

export type ComparisonHandoffBase = {
  windowKey: string
  filePath: string
  draft?: string
  sourceLost?: true
}

/** In-flight desktop handoff, not part of an editor view's saved or remote layout. */
export type FileComparisonTransfer = {
  [Side in keyof FileComparison]: FileComparisonSide & {
    draft?: string
    lastKnownDiskSignature?: string
    sourceLost?: string
    lostText?: string
    handoffBase?: ComparisonHandoffBase
  }
}

export type GitRevisionFile = {
  oid: string
  path: string
  git: {
    target: RuntimeClientTarget
    worktreeId: string | null | undefined
    worktreePath: string
    connectionId?: string
  }
}

export type DiffSource =
  | 'unstaged'
  | 'staged'
  | 'branch'
  | 'commit'
  | 'combined-all'
  | 'combined-uncommitted'
  | 'combined-branch'
  | 'combined-commit'
  | 'ref-worktree'
  | 'combined-ref-worktree'

export type BranchCompareSnapshot = Pick<
  GitBranchCompareSummary,
  'baseRef' | 'baseOid' | 'compareRef' | 'headOid' | 'mergeBase'
> & {
  compareVersion: string
}

export type CommitCompareSnapshot = Pick<
  GitCommitCompareSummary,
  'commitOid' | 'parentOid' | 'compareRef' | 'baseRef'
> & {
  compareVersion: string
  subject?: string
  message?: string
}

/** A ref compared with the working tree; `commitOid` is what `ref` named when the tab opened. */
export type RefWorktreeCompareSnapshot = {
  ref: string
  label: string
  commitOid: string
}

export type CombinedDiffAlternate = {
  source: 'combined-all' | 'combined-branch'
  branchCompare?: BranchCompareSnapshot
}

export type OpenConflictMetadata = {
  kind: 'conflict-editable' | 'conflict-placeholder'
  conflictKind: GitConflictKind
  conflictStatus: GitConflictResolutionStatus
  conflictStatusSource: GitConflictStatusSource
  message?: string
  guidance?: string
}

export type ConflictReviewEntry = {
  path: string
  conflictKind: GitConflictKind
}

export type ConflictReviewState = {
  source: 'live-summary' | 'combined-diff-exclusion'
  snapshotTimestamp: number
  entries: ConflictReviewEntry[]
  selectedFileId?: string
}

export type CombinedDiffSkippedConflict = {
  path: string
  conflictKind: GitConflictKind
}

export type OpenCheckRunDetailsState = {
  contextKey: string
  check: PRCheckDetail
  requestId?: number
  details: PRCheckRunDetails | null
  loading: boolean
  error: string | null
  githubRepository?: GitHubRepositoryIdentity | null
  /** Why: fork/cross-project MR jobs live outside the repo's own project, so reloads need the pipeline's project. */
  gitlabProjectRef?: GitLabProjectRef | null
}

/** An editor tab's view, keyed by its mode, with exactly the open-file fields that mode uses today. The view is not saved. */
export type EditorTabView =
  | { mode: 'edit'; conflict?: OpenConflictMetadata; gitRevision?: GitRevisionFile }
  | {
      mode: 'diff'
      fileComparison?: FileComparison
      diffSource?: DiffSource
      branchCompare?: BranchCompareSnapshot
      commitCompare?: CommitCompareSnapshot
      branchOldPath?: string
      combinedAlternate?: CombinedDiffAlternate
      combinedAreaFilter?: string
      branchEntriesSnapshot?: GitBranchChangeEntry[]
      commitEntriesSnapshot?: GitBranchChangeEntry[]
      refWorktreeCompare?: RefWorktreeCompareSnapshot
      refWorktreeEntriesSnapshot?: GitRefWorkingTreeChangeEntry[]
      uncommittedEntriesSnapshot?: GitStatusEntry[]
      skippedConflicts?: CombinedDiffSkippedConflict[]
    }
  | {
      mode: 'markdown-preview'
      markdownPreviewSourceFileId?: string
      markdownPreviewAnchor?: string
    }
  | { mode: 'conflict-review'; conflictReview?: ConflictReviewState }
  | { mode: 'git-graph' }
  | { mode: 'pull-request' }
  | { mode: 'check-details'; checkRunDetails?: OpenCheckRunDetailsState }
