import type { GitRuntimeOptions } from '../../git/command-runner/git-runtime-options'
import { checkIgnoredPaths } from '../../git/source-control/ignores/check-ignored-paths'
import { checkoutBranch, listLocalBranches } from '../../git/worktrees/checkout/checkout'
import { getHistory, getHistoryRefs } from '../../git/source-control/history'
import { gitFastForward, gitFetch, gitPull, gitPush } from '../../git/remotes/remote'
import { getRemoteCommitUrl, getRemoteFileUrl } from '../../git/remotes/repo-remote-queries'
import { awaitWindowsHostGitEnvironmentReady } from '../../git/command-runner/host-routing/windows-host-git-environment'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import {
  abortMerge,
  abortRebase,
  detectConflictOperation,
  readRebaseAutoStash
} from '../../git/source-control/mutations/git-conflict-operation'
import {
  bulkDiscardChanges,
  discardChanges
} from '../../git/source-control/mutations/discard-changes'
import { discardStagedChanges } from '../../git/source-control/mutations/discard-staged-changes'
import {
  bulkStageFiles,
  bulkUnstageFiles,
  resolveConflict,
  stageFile,
  stageWorktreeChanges,
  unstageFile
} from '../../git/source-control/mutations/staging'
import { stageFileContent } from '../../git/source-control/mutations/stage-content'
import { commitChanges, completeMerge } from '../../git/source-control/mutations/commit-changes'
import {
  mergeRef,
  rebaseOntoRef,
  resetToCommit,
  undoLastCommit
} from '../../git/worktrees/checkout/head-ref-actions'
import {
  deleteLocalBranch,
  renameLocalBranch
} from '../../git/worktrees/checkout/local-branch-mutations'
import { getBranchCompare } from '../../git/source-control/comparisons/branch-compare'
import { getCommitCompare } from '../../git/source-control/comparisons/commit-compare'
import { getCommitDiff } from '../../git/source-control/comparisons/commit-diff'
import { getRefWorkingTreeChanges } from '../../git/source-control/comparisons/ref-working-tree-compare'
import { getRefWorkingTreeDiff } from '../../git/source-control/comparisons/ref-working-tree-diff'
import { fetchGitBranch, pushGitCommit } from '../../git/remotes/remote-branch-updates'
import { getDiff } from '../../git/source-control/diffs/file-diff'
import { getBlame } from '../../git/source-control/blame/git-blame-read'
import { getStagedCommitContext } from '../../git/source-control/mutations/staged-commit-context'
import { getStatus } from '../../git/source-control/status/status-read'
import { getSubmoduleStatus } from '../../git/source-control/submodules/submodule-status'
import { runSubmoduleAction } from '../../git/source-control/submodules/submodule-actions'
import {
  applyGitStash,
  createGitStash,
  dropGitStash,
  dropGitStashes,
  listGitStashes
} from '../../git/source-control/stash/git-stash'
import { createGitTag, deleteGitTag, listGitTags } from '../../git/source-control/tags/git-tag'
import {
  addGitRemote,
  deleteGitRemoteRef,
  fetchGitRemote,
  listGitRemotes,
  pruneGitRemote,
  pushGitRef,
  removeGitRemote
} from '../../git/remotes/remote-management'
import { getUpstreamStatus } from '../../git/source-control/upstream/upstream'
import { listWorktrees } from '../../git/worktrees/catalog/worktree-scan-cache'
import { listGitWorktreeEntries } from '../../git/worktrees/catalog/git-worktree-entries'
import { listGitContributors } from '../../git/source-control/contributors/git-contributors'
import type { IGitProvider } from './provider-contract'
import type { GitDiffContentOptions } from '../../git/source-control/diffs/git-blob-read'

/** Per-worktree execution options; build one provider per call and never cache it (WSL routing). */
export type LocalGitProviderOptions = GitRuntimeOptions & {
  diffContent?: GitDiffContentOptions
  /** Shared symlinks Git cannot ignore. Lazy: only status and stage-all read the repo config. */
  getSharedLinkPaths?: () => readonly string[]
}

/** Methods needing extra local inputs, such as repo paths or pinned diffs, retain their existing call sites. */
export type LocalGitProvider = Omit<
  IGitProvider,
  | 'getBranchDiff'
  | 'addWorktree'
  | 'removeWorktree'
  | 'isGitRepoAsync'
  | 'worktreeIsClean'
  | 'renameCurrentBranch'
  | 'forceDeletePreservedBranch'
>

// Rare branch mutations load on first use; reads and everyday mutations stay eager.
const createBranchModule = () => import('../../git/worktrees/checkout/create-branch')
const commitActionsModule = () => import('../../git/worktrees/checkout/commit-actions')
const forkSyncModule = () => import('../../git/remotes/fork-sync')
const remoteRebaseModule = () => import('../../git/remotes/remote-rebase')
const rebaseContinueModule = () => import('../../git/source-control/mutations/rebase-continue')

export function createLocalGitProvider(options: LocalGitProviderOptions = {}): LocalGitProvider {
  const { getSharedLinkPaths = () => [], diffContent, ...base } = options
  const interactive = { ...base, admissionTier: 'interactive' as const }
  return {
    getStatus: (worktreePath, statusOptions) => {
      // Shared directory symlinks do not match Git directory-only ignore rules.
      const sharedLinkPaths = getSharedLinkPaths()
      return getStatus(worktreePath, {
        ...statusOptions,
        ...base,
        admissionTier: statusOptions?.admissionTier ?? 'status',
        ...(sharedLinkPaths.length > 0 ? { sharedLinkPaths } : {})
      })
    },
    getSubmoduleStatus: (worktreePath, submodulePath, area = 'unstaged', statusOptions) =>
      getSubmoduleStatus(worktreePath, submodulePath, {
        ...interactive,
        ...(statusOptions?.ignoreSubmodules
          ? { ignoreSubmodules: statusOptions.ignoreSubmodules }
          : {}),
        ...(area === 'staged' ? { staged: true } : {})
      }),
    runSubmoduleAction: (worktreePath, action, actionOptions) =>
      runSubmoduleAction(worktreePath, action, {
        ...interactive,
        ...(actionOptions?.signal ? { signal: actionOptions.signal } : {}),
        ...(actionOptions?.onStderr ? { onStderr: actionOptions.onStderr } : {})
      }),
    listStashes: (worktreePath) => listGitStashes(worktreePath, base),
    createStash: (worktreePath, stashOptions) =>
      createGitStash(worktreePath, stashOptions ?? {}, interactive),
    applyStash: (worktreePath, index, applyOptions) =>
      applyGitStash(
        worktreePath,
        index,
        applyOptions?.pop === true,
        interactive,
        applyOptions?.commit
      ),
    dropStash: (worktreePath, index, commit) =>
      dropGitStash(worktreePath, index, interactive, commit),
    dropStashes: (worktreePath, commits) => dropGitStashes(worktreePath, commits, interactive),
    listTags: (worktreePath) => listGitTags(worktreePath, base),
    createTag: (worktreePath, name, message, target) =>
      createGitTag(worktreePath, name, message, target, interactive),
    deleteTag: (worktreePath, name) => deleteGitTag(worktreePath, name, interactive),
    listRemotes: (worktreePath) => listGitRemotes(worktreePath, base),
    addRemote: (worktreePath, name, url) => addGitRemote(worktreePath, name, url, interactive),
    removeRemote: (worktreePath, name) => removeGitRemote(worktreePath, name, interactive),
    fetchNamedRemote: (worktreePath, name) => fetchGitRemote(worktreePath, name, interactive),
    pruneRemote: (worktreePath, name) => pruneGitRemote(worktreePath, name, interactive),
    pushRef: (worktreePath, remote, ref, pushOptions) =>
      pushGitRef(worktreePath, remote, ref, pushOptions?.setUpstream === true, interactive),
    deleteRemoteRef: (worktreePath, remote, ref) =>
      deleteGitRemoteRef(worktreePath, remote, ref, interactive),
    fetchBranch: (worktreePath, target) => fetchGitBranch(worktreePath, target, interactive),
    pushCommit: (worktreePath, target) => pushGitCommit(worktreePath, target, interactive),
    getRefWorkingTreeChanges: (worktreePath, ref) =>
      getRefWorkingTreeChanges(worktreePath, ref, interactive),
    getRefWorkingTreeDiff: (worktreePath, args) =>
      getRefWorkingTreeDiff(worktreePath, args, interactive),
    undoCommit: (worktreePath, commitId) => undoLastCommit(worktreePath, commitId, interactive),
    resetToCommit: (worktreePath, commitId, mode) =>
      resetToCommit(worktreePath, commitId, mode, interactive),
    mergeRef: (worktreePath, ref) => mergeRef(worktreePath, ref, interactive),
    rebaseOntoRef: (worktreePath, ref) => rebaseOntoRef(worktreePath, ref, interactive),
    deleteBranch: (worktreePath, name, deleteOptions) =>
      deleteLocalBranch(worktreePath, name, deleteOptions?.force === true, interactive),
    renameBranch: (worktreePath, name, newName) =>
      renameLocalBranch(worktreePath, name, newName, interactive),
    checkIgnoredPaths: (worktreePath, relativePaths) =>
      checkIgnoredPaths(worktreePath, relativePaths, interactive),
    getHistoryRefs: (worktreePath, query) => getHistoryRefs(worktreePath, query, interactive),
    getHistory: (worktreePath, historyOptions = {}) =>
      getHistory(worktreePath, { ...historyOptions, ...interactive }),
    listContributors: (worktreePath, scope) =>
      listGitContributors(worktreePath, scope, interactive),
    listWorktreeEntries: (worktreePath) => listGitWorktreeEntries(worktreePath, interactive),
    commit: (worktreePath, message, commitOptions) =>
      commitChanges(worktreePath, message, { ...interactive, ...commitOptions }),
    createBranch: async (worktreePath, name, startPoint) =>
      (await createBranchModule()).createBranch(worktreePath, name, startPoint, interactive),
    applyCommit: async (worktreePath, operation, commitId) =>
      (await commitActionsModule()).applyCommit(worktreePath, operation, commitId, interactive),
    recoverSequencer: async (worktreePath, operation, action, request) =>
      (await commitActionsModule()).recoverSequencer(
        worktreePath,
        operation,
        action,
        interactive,
        request
      ),
    completeMerge: (worktreePath) => completeMerge(worktreePath, interactive),
    getStagedCommitContext: (worktreePath) => getStagedCommitContext(worktreePath, interactive),
    getDiff: (worktreePath, filePath, staged, compareAgainstHead, oldPath) =>
      getDiff(worktreePath, filePath, staged, compareAgainstHead, {
        ...interactive,
        ...diffContent,
        ...(oldPath ? { oldPath } : {})
      }),
    getBlame: (worktreePath, filePath, knownHeadOid, includeWorkingTree, revision) =>
      getBlame(worktreePath, filePath, base, knownHeadOid, includeWorkingTree, revision),
    stageFile: (worktreePath, filePath) => stageFile(worktreePath, filePath, interactive),
    stageFileContent: (worktreePath, filePath, content) =>
      stageFileContent(worktreePath, filePath, content, interactive),
    resolveConflict: (worktreePath, filePath, resolution) =>
      resolveConflict(worktreePath, filePath, resolution, interactive),
    unstageFile: (worktreePath, filePath) => unstageFile(worktreePath, filePath, interactive),
    bulkStageFiles: async (worktreePath, filePaths, scope) => {
      if (scope) {
        await stageWorktreeChanges(worktreePath, scope, {
          ...interactive,
          sharedLinkPaths: getSharedLinkPaths()
        })
        return
      }
      await bulkStageFiles(worktreePath, filePaths, interactive)
    },
    bulkUnstageFiles: (worktreePath, filePaths) =>
      bulkUnstageFiles(worktreePath, filePaths, interactive),
    discardChanges: (worktreePath, filePath) => discardChanges(worktreePath, filePath, interactive),
    bulkDiscardChanges: (worktreePath, filePaths) =>
      bulkDiscardChanges(worktreePath, filePaths, interactive),
    discardStagedChanges: (worktreePath, filePaths) =>
      discardStagedChanges(worktreePath, filePaths, interactive),
    detectConflictOperation: (worktreePath) => detectConflictOperation(worktreePath, base),
    abortMerge: (worktreePath, request) => abortMerge(worktreePath, interactive, request),
    abortRebase: (worktreePath, request) => abortRebase(worktreePath, interactive, request),
    continueRebase: async (worktreePath, action, request) =>
      (await rebaseContinueModule()).continueRebase(worktreePath, action, {
        ...interactive,
        ...request
      }),
    readRebaseAutoStash: (worktreePath) => readRebaseAutoStash(worktreePath, base),
    checkoutBranch: (worktreePath, branch, creation, detached) =>
      checkoutBranch(
        worktreePath,
        branch,
        { ...interactive, ...(detached ? { detached } : {}) },
        creation
      ),
    listLocalBranches: (worktreePath) => listLocalBranches(worktreePath, base),
    getBranchCompare: (worktreePath, baseRef, compareOptions, headRef) =>
      getBranchCompare(
        worktreePath,
        baseRef,
        {
          ...base,
          admissionTier: compareOptions?.admissionTier ?? 'interactive'
        },
        headRef
      ),
    getCommitCompare: (worktreePath, commitId) =>
      getCommitCompare(worktreePath, commitId, interactive),
    getUpstreamStatus: (worktreePath, pushTarget, upstreamOptions) =>
      getUpstreamStatus(worktreePath, pushTarget, {
        ...base,
        ...(upstreamOptions?.divergedProbeMode
          ? { divergedProbeMode: upstreamOptions.divergedProbeMode }
          : {})
      }),
    pushBranch: (worktreePath, publish, pushTarget, pushOptions) =>
      gitPush(worktreePath, publish === true, pushTarget, {
        forceWithLease: pushOptions?.forceWithLease === true,
        ...interactive
      }),
    pullBranch: (worktreePath, pushTarget, afterFetch) =>
      gitPull(worktreePath, pushTarget, interactive, afterFetch),
    fastForwardBranch: (worktreePath, pushTarget) =>
      gitFastForward(worktreePath, pushTarget, interactive),
    rebaseFromBase: async (worktreePath, baseRef) =>
      (await remoteRebaseModule()).gitPullRebaseFromBase(worktreePath, baseRef, interactive),
    fetchRemote: (worktreePath, pushTarget, forSync) =>
      gitFetch(worktreePath, pushTarget, interactive, forSync),
    syncForkDefaultBranch: async (worktreePath, expectedUpstream, resolveForkParent) =>
      (await forkSyncModule()).gitSyncForkDefaultBranch(worktreePath, expectedUpstream, {
        ...interactive,
        ...(resolveForkParent ? { resolveForkParent } : {})
      }),
    getCommitDiff: (worktreePath, args) =>
      getCommitDiff(worktreePath, args, { ...interactive, ...diffContent }),
    listWorktrees: (repoPath, listOptions) =>
      listWorktrees(repoPath, listOptions?.signal ? { ...base, signal: listOptions.signal } : base),
    exec: (args, cwd, execOptions) =>
      gitExecFileAsync(args, {
        ...base,
        cwd,
        ...(execOptions?.signal ? { signal: execOptions.signal } : {}),
        ...(execOptions?.timeoutMs === undefined ? {} : { timeout: execOptions.timeoutMs })
      }),
    getRemoteFileUrl: async (worktreePath, relativePath, line, endLine) => {
      await awaitWindowsHostGitEnvironmentReady({ ...base, cwd: worktreePath })
      return getRemoteFileUrl(worktreePath, relativePath, line, endLine, base)
    },
    getRemoteCommitUrl: async (worktreePath, sha) => {
      await awaitWindowsHostGitEnvironmentReady({ cwd: worktreePath })
      return getRemoteCommitUrl(worktreePath, sha)
    }
  }
}
