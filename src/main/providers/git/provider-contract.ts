import type {
  GitCommitAction,
  GitCommitActionResult
} from '../../../shared/git/commands/git-commit-action'
import type { GitPushRefTarget, GitResetMode } from '../../../shared/git/commands/git-ref-actions'
import type {
  GitBranchCompareResult,
  GitCommitCompareResult,
  GitDiffResult,
  GitRefWorkingTreeChanges,
  GitRefWorkingTreeDiffResult
} from '../../../shared/git/diff/git-diff-compare-types'
import type {
  GitForkSyncExpectedUpstream,
  GitForkSyncResult
} from '../../../shared/git/remotes/git-fork-sync'
import type { GitUpstreamDivergedProbeMode } from '../../../shared/git/remotes/git-upstream-status'
import type {
  GitAbortOperationRequest,
  ContinueRebaseAction,
  ContinueRebaseRequest,
  ContinueRebaseResult,
  GitConflictOperation,
  RebaseFromBaseResult,
  GitPullResult,
  GitStagingArea,
  GitStatusResult,
  GitUpstreamStatus
} from '../../../shared/git/status/git-status-types'
import type { GitStageWorktreeScope } from '../../../shared/git/paths/git-stage-worktree-scope'
import type { RemoveWorktreeResult } from '../../../shared/worktree/create-types'
import type { GitPushTarget, GitWorktreeInfo } from '../../../shared/worktree/types'
import type { GitCommitOutcome } from '../../../shared/host-copy/host-copy'
import type {
  GitHistoryItemRef,
  GitHistoryOptions,
  GitHistoryResult
} from '../../../shared/git/history/git-history-types'
import type { CommitMessageDraftContext } from '../../../shared/source-control/ai/generation/commit-message-generation'
import type { ConflictResolution } from '../../../shared/source-control/listing/source-control-entry-actions'
import type { GitProviderStatusOptions } from './status-options'
import type { BranchSwitchCreation } from '../../../shared/git/branch-switch-target'
import type { RuntimeGitLocalBranches } from '../../../shared/worktree/catalog/runtime-worktree-contracts'
import type { GitAdmissionTier } from '../../../shared/rpc-contract/source-control/git-admission-tier-params'
import type { GitBlameResult } from '../../../shared/git/blame/git-blame-types'
import type {
  BulkDiscardResult,
  DiscardStagedResult
} from '../../../shared/source-control/listing/source-control-discard-all-sequence'
import type { GitSubmoduleAction } from '../../../shared/git/submodules/git-submodule-action'
import type {
  GitStashApplyResult,
  GitStashCreateOptions,
  GitStashDropManyResult,
  GitStashEntry
} from '../../../shared/git/stash/git-stash'
import type { GitTagEntry } from '../../../shared/git/tags/git-tag'
import type { GitRemoteEntry } from '../../../shared/git/remotes/git-remote-entry'
import type {
  GitContributor,
  GitContributorScope
} from '../../../shared/git/contributors/git-contributor'
import type { GitWorktreeListEntry } from '../../../shared/git/worktrees/git-worktree-list-entry'

export type IGitProvider = {
  getStatus(worktreePath: string, options?: GitProviderStatusOptions): Promise<GitStatusResult>
  getSubmoduleStatus(
    worktreePath: string,
    submodulePath: string,
    area?: GitStagingArea,
    options?: { ignoreSubmodules?: 'all' | 'dirty' | 'untracked' }
  ): Promise<GitStatusResult>
  runSubmoduleAction(
    worktreePath: string,
    action: GitSubmoduleAction,
    options?: { signal?: AbortSignal; onStderr?: (chunk: string) => void }
  ): Promise<void>
  listStashes(worktreePath: string): Promise<GitStashEntry[]>
  createStash(worktreePath: string, options?: GitStashCreateOptions): Promise<void>
  /** `commit` names the entry instead of `index`, which another writer may shift. */
  applyStash(
    worktreePath: string,
    index: number,
    options?: { pop?: boolean; commit?: string }
  ): Promise<GitStashApplyResult>
  dropStash(worktreePath: string, index: number, commit?: string): Promise<void>
  /** Drops these entries by commit; one pushed since they were listed is kept. */
  dropStashes(worktreePath: string, commits: readonly string[]): Promise<GitStashDropManyResult>
  listTags(worktreePath: string): Promise<GitTagEntry[]>
  createTag(worktreePath: string, name: string, message?: string, target?: string): Promise<void>
  deleteTag(worktreePath: string, name: string): Promise<void>
  listRemotes(worktreePath: string): Promise<GitRemoteEntry[]>
  addRemote(worktreePath: string, name: string, url: string): Promise<void>
  removeRemote(worktreePath: string, name: string): Promise<void>
  fetchNamedRemote(worktreePath: string, name: string): Promise<void>
  pruneRemote(worktreePath: string, name: string): Promise<void>
  pushRef(
    worktreePath: string,
    remote: string,
    ref: GitPushRefTarget,
    options?: { setUpstream?: boolean }
  ): Promise<void>
  deleteRemoteRef(worktreePath: string, remote: string, ref: GitPushRefTarget): Promise<void>
  fetchBranch(
    worktreePath: string,
    target: { remote: string; remoteBranch: string; branch?: string }
  ): Promise<void>
  pushCommit(
    worktreePath: string,
    target: { remote: string; commitId: string; remoteBranch: string }
  ): Promise<void>
  getRefWorkingTreeChanges(worktreePath: string, ref: string): Promise<GitRefWorkingTreeChanges>
  getRefWorkingTreeDiff(
    worktreePath: string,
    args: { commitOid: string; filePath: string; oldPath?: string }
  ): Promise<GitRefWorkingTreeDiffResult>
  undoCommit(worktreePath: string, commitId: string): Promise<void>
  resetToCommit(worktreePath: string, commitId: string, mode: GitResetMode): Promise<void>
  mergeRef(worktreePath: string, ref: string): Promise<GitCommitActionResult>
  rebaseOntoRef(worktreePath: string, ref: string): Promise<GitCommitActionResult>
  deleteBranch(worktreePath: string, name: string, options?: { force?: boolean }): Promise<void>
  renameBranch(
    worktreePath: string,
    name: string,
    newName: string
  ): Promise<{ renamedCurrent: boolean }>
  checkIgnoredPaths(worktreePath: string, relativePaths: string[]): Promise<string[]>
  getHistoryRefs(worktreePath: string, query?: string): Promise<GitHistoryItemRef[]>
  getHistory(worktreePath: string, options?: GitHistoryOptions): Promise<GitHistoryResult>
  listContributors(worktreePath: string, scope?: GitContributorScope): Promise<GitContributor[]>
  listWorktreeEntries(worktreePath: string): Promise<GitWorktreeListEntry[]>
  commit(
    worktreePath: string,
    message: string,
    options?: { amend?: boolean }
  ): Promise<GitCommitOutcome>
  createBranch(
    worktreePath: string,
    name: string,
    startPoint: string
  ): Promise<GitCommitActionResult>
  applyCommit(
    worktreePath: string,
    operation: GitCommitAction,
    commitId: string
  ): Promise<GitCommitActionResult>
  recoverSequencer(
    worktreePath: string,
    operation: GitCommitAction,
    action: 'abort' | 'continue',
    request?: GitAbortOperationRequest
  ): Promise<GitCommitActionResult | void>
  completeMerge(worktreePath: string): Promise<GitCommitOutcome>
  getStagedCommitContext(worktreePath: string): Promise<CommitMessageDraftContext | null>
  getDiff(
    worktreePath: string,
    filePath: string,
    staged: boolean,
    compareAgainstHead?: boolean,
    oldPath?: string
  ): Promise<GitDiffResult>
  getBlame(
    worktreePath: string,
    filePath: string,
    knownHeadOid?: string,
    includeWorkingTree?: boolean,
    revision?: string
  ): Promise<GitBlameResult>
  stageFile(worktreePath: string, filePath: string): Promise<void>
  /** Writes `content` as the path's index entry (partial staging). */
  stageFileContent(worktreePath: string, filePath: string, content: string): Promise<void>
  resolveConflict(
    worktreePath: string,
    filePath: string,
    resolution: ConflictResolution
  ): Promise<void>
  unstageFile(worktreePath: string, filePath: string): Promise<void>
  bulkStageFiles(
    worktreePath: string,
    filePaths: string[],
    scope?: GitStageWorktreeScope
  ): Promise<void>
  bulkUnstageFiles(worktreePath: string, filePaths: string[]): Promise<void>
  discardChanges(worktreePath: string, filePath: string): Promise<void>
  bulkDiscardChanges(worktreePath: string, filePaths: string[]): Promise<BulkDiscardResult>
  discardStagedChanges(worktreePath: string, filePaths: string[]): Promise<DiscardStagedResult>
  detectConflictOperation(worktreePath: string): Promise<GitConflictOperation>
  abortMerge(worktreePath: string, request?: GitAbortOperationRequest): Promise<void>
  abortRebase(worktreePath: string, request?: GitAbortOperationRequest): Promise<void>
  continueRebase(
    worktreePath: string,
    action: ContinueRebaseAction,
    request?: ContinueRebaseRequest
  ): Promise<ContinueRebaseResult>
  readRebaseAutoStash(worktreePath: string): Promise<boolean>
  /** `skippedPaths`: files git could not replace (held open on Windows) though the switch landed. */
  checkoutBranch(
    worktreePath: string,
    branch: string,
    creation?: BranchSwitchCreation,
    detached?: boolean
  ): Promise<{ skippedPaths: string[] }>
  listLocalBranches(worktreePath: string): Promise<RuntimeGitLocalBranches>
  getBranchCompare(
    worktreePath: string,
    baseRef: string,
    options?: { admissionTier?: GitAdmissionTier },
    headRef?: string
  ): Promise<GitBranchCompareResult>
  getCommitCompare(worktreePath: string, commitId: string): Promise<GitCommitCompareResult>
  getUpstreamStatus(
    worktreePath: string,
    pushTarget?: GitPushTarget,
    options?: { divergedProbeMode?: GitUpstreamDivergedProbeMode }
  ): Promise<GitUpstreamStatus>
  pushBranch(
    worktreePath: string,
    publish?: boolean,
    pushTarget?: GitPushTarget,
    options?: { forceWithLease?: boolean }
  ): Promise<void>
  pullBranch(
    worktreePath: string,
    pushTarget?: GitPushTarget,
    afterFetch?: boolean
  ): Promise<GitPullResult>
  fastForwardBranch(worktreePath: string, pushTarget?: GitPushTarget): Promise<GitPullResult>
  rebaseFromBase(worktreePath: string, baseRef: string): Promise<RebaseFromBaseResult>
  fetchRemote(worktreePath: string, pushTarget?: GitPushTarget, forSync?: boolean): Promise<void>
  syncForkDefaultBranch(
    worktreePath: string,
    expectedUpstream: GitForkSyncExpectedUpstream,
    resolveForkParent?: (
      originPath: string,
      signal: AbortSignal
    ) => Promise<GitForkSyncExpectedUpstream | null>
  ): Promise<GitForkSyncResult>
  getBranchDiff(
    worktreePath: string,
    baseRef: string,
    options?: { includePatch?: boolean; filePath?: string; oldPath?: string; headOid?: string }
  ): Promise<GitDiffResult[]>
  getCommitDiff(
    worktreePath: string,
    args: { commitOid: string; parentOid?: string | null; filePath: string; oldPath?: string }
  ): Promise<GitDiffResult>
  listWorktrees(repoPath: string, options?: { signal?: AbortSignal }): Promise<GitWorktreeInfo[]>
  addWorktree(
    repoPath: string,
    branchName: string,
    targetDir: string,
    options?: { base?: string; checkoutExistingBranch?: boolean; noCheckout?: boolean }
  ): Promise<void>
  removeWorktree(
    worktreePath: string,
    force?: boolean,
    options?: { deleteBranch?: boolean; forceBranchDelete?: boolean }
  ): Promise<RemoveWorktreeResult>
  renameCurrentBranch?(worktreePath: string, newBranch: string): Promise<void>
  forceDeletePreservedBranch?(
    repoPath: string,
    branchName: string,
    expectedHead: string
  ): Promise<void>
  isGitRepoAsync(dirPath: string): Promise<{ isRepo: boolean; rootPath: string | null }>
  exec(
    args: string[],
    cwd: string,
    options?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<{ stdout: string; stderr: string }>
  getRemoteFileUrl(
    worktreePath: string,
    relativePath: string,
    line: number,
    endLine?: number
  ): Promise<string | null>
  getRemoteCommitUrl(worktreePath: string, sha: string): Promise<string | null>
  worktreeIsClean(
    worktreePath: string,
    options?: { includeUntracked?: boolean }
  ): Promise<{ clean: boolean; stdout?: string }>
}
