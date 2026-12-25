import type { RuntimeGitDiffCommands } from './runtime-git-diff-commands'
import type { RuntimeGitGenerationCommands } from './runtime-git-generation-commands'
import type { RuntimeGitStagingCommands } from './runtime-git-staging-commands'
import type { RuntimeGitStatusCommands } from './runtime-git-status-commands'
import type { RuntimeGitSyncCommands } from './runtime-git-sync-commands'
import type { RuntimeGitStashCommands } from './runtime-git-stash-commands'
import type { RuntimeGitTagCommands } from './runtime-git-tag-commands'
import type { RuntimeGitRemoteCommands } from './runtime-git-remote-commands'
import type { RuntimeGitRefActionCommands } from './runtime-git-ref-action-commands'
import type { RuntimeGitRepositoryViewCommands } from './runtime-git-repository-view-commands'
import type { RuntimeGitRefWorkingTreeCommands } from './runtime-git-ref-working-tree-commands'
import type { RuntimeGitCommandHost } from './runtime-git-command-target'
import { lazyInstance } from './runtime-git-lazy-instance'

export class RuntimeGitCommands {
  readonly getRuntimeGitStatus: RuntimeGitStatusCommands['getRuntimeGitStatus']
  readonly getRuntimeGitSubmoduleStatus: RuntimeGitStatusCommands['getRuntimeGitSubmoduleStatus']
  readonly runRuntimeGitUserAct: RuntimeGitStatusCommands['runRuntimeGitUserAct']
  readonly checkRuntimeGitIgnoredPaths: RuntimeGitStatusCommands['checkRuntimeGitIgnoredPaths']
  readonly getRuntimeGitRefs: RuntimeGitStatusCommands['getRuntimeGitRefs']
  readonly searchRuntimeGitRemoteRefs: RuntimeGitStatusCommands['searchRuntimeGitRemoteRefs']
  readonly getRuntimeGitHistory: RuntimeGitStatusCommands['getRuntimeGitHistory']
  readonly getRuntimeGitConflictOperation: RuntimeGitStatusCommands['getRuntimeGitConflictOperation']
  readonly getRuntimeGitMutationInFlight: RuntimeGitStatusCommands['getRuntimeGitMutationInFlight']
  readonly readRuntimeWorktreeAtRiskLocalFiles: RuntimeGitStatusCommands['readRuntimeWorktreeAtRiskLocalFiles']
  readonly switchRuntimeGitBranch: RuntimeGitStatusCommands['switchRuntimeGitBranch']
  readonly checkoutRuntimeGitBranch: RuntimeGitStatusCommands['checkoutRuntimeGitBranch']
  readonly listRuntimeGitLocalBranches: RuntimeGitStatusCommands['listRuntimeGitLocalBranches']
  readonly getRuntimeGitDiff: RuntimeGitDiffCommands['getRuntimeGitDiff']
  readonly getRuntimeGitBranchCompare: RuntimeGitDiffCommands['getRuntimeGitBranchCompare']
  readonly getRuntimeGitCommitCompare: RuntimeGitDiffCommands['getRuntimeGitCommitCompare']
  readonly getRuntimeGitBranchDiff: RuntimeGitDiffCommands['getRuntimeGitBranchDiff']
  readonly getRuntimeGitCommitDiff: RuntimeGitDiffCommands['getRuntimeGitCommitDiff']
  readonly getRuntimeGitRemoteFileUrl: RuntimeGitDiffCommands['getRuntimeGitRemoteFileUrl']
  readonly getRuntimeGitRemoteCommitUrl: RuntimeGitDiffCommands['getRuntimeGitRemoteCommitUrl']
  readonly getRuntimeGitCommitLineDiff: RuntimeGitDiffCommands['getRuntimeGitCommitLineDiff']
  readonly getRuntimeGitBlame: RuntimeGitDiffCommands['getRuntimeGitBlame']
  readonly abortRuntimeGitMerge: RuntimeGitSyncCommands['abortRuntimeGitMerge']
  readonly abortRuntimeGitRebase: RuntimeGitSyncCommands['abortRuntimeGitRebase']
  readonly continueRuntimeGitRebase: RuntimeGitSyncCommands['continueRuntimeGitRebase']
  readonly readRuntimeGitRebaseAutoStash: RuntimeGitSyncCommands['readRuntimeGitRebaseAutoStash']
  readonly runRuntimeGitSubmoduleAction: RuntimeGitSyncCommands['runRuntimeGitSubmoduleAction']
  readonly listRuntimeGitStashes: RuntimeGitStashCommands['listRuntimeGitStashes']
  readonly createRuntimeGitStash: RuntimeGitStashCommands['createRuntimeGitStash']
  readonly applyRuntimeGitStash: RuntimeGitStashCommands['applyRuntimeGitStash']
  readonly dropRuntimeGitStash: RuntimeGitStashCommands['dropRuntimeGitStash']
  readonly dropRuntimeGitStashes: RuntimeGitStashCommands['dropRuntimeGitStashes']
  readonly listRuntimeGitTags: RuntimeGitTagCommands['listRuntimeGitTags']
  readonly createRuntimeGitTag: RuntimeGitTagCommands['createRuntimeGitTag']
  readonly deleteRuntimeGitTag: RuntimeGitTagCommands['deleteRuntimeGitTag']
  readonly listRuntimeGitRemotes: RuntimeGitRemoteCommands['listRuntimeGitRemotes']
  readonly addRuntimeGitRemote: RuntimeGitRemoteCommands['addRuntimeGitRemote']
  readonly removeRuntimeGitRemote: RuntimeGitRemoteCommands['removeRuntimeGitRemote']
  readonly fetchRuntimeGitRemote: RuntimeGitRemoteCommands['fetchRuntimeGitRemote']
  readonly pruneRuntimeGitRemote: RuntimeGitRemoteCommands['pruneRuntimeGitRemote']
  readonly pushRuntimeGitRef: RuntimeGitRemoteCommands['pushRuntimeGitRef']
  readonly deleteRuntimeGitRemoteRef: RuntimeGitRemoteCommands['deleteRuntimeGitRemoteRef']
  readonly fastForwardRuntimeGitBranch: RuntimeGitRemoteCommands['fastForwardRuntimeGitBranch']
  readonly pushRuntimeGitCommit: RuntimeGitRemoteCommands['pushRuntimeGitCommit']
  readonly getRuntimeGitRefWorkingTreeChanges: RuntimeGitRefWorkingTreeCommands['getRuntimeGitRefWorkingTreeChanges']
  readonly getRuntimeGitRefWorkingTreeDiff: RuntimeGitRefWorkingTreeCommands['getRuntimeGitRefWorkingTreeDiff']
  readonly undoRuntimeGitCommit: RuntimeGitRefActionCommands['undoRuntimeGitCommit']
  readonly resetRuntimeGit: RuntimeGitRefActionCommands['resetRuntimeGit']
  readonly mergeRuntimeGitRef: RuntimeGitRefActionCommands['mergeRuntimeGitRef']
  readonly rebaseRuntimeGitOntoRef: RuntimeGitRefActionCommands['rebaseRuntimeGitOntoRef']
  readonly deleteRuntimeGitBranch: RuntimeGitRefActionCommands['deleteRuntimeGitBranch']
  readonly renameRuntimeGitBranch: RuntimeGitRefActionCommands['renameRuntimeGitBranch']
  readonly listRuntimeGitWorktrees: RuntimeGitRepositoryViewCommands['listRuntimeGitWorktrees']
  readonly listRuntimeGitContributors: RuntimeGitRepositoryViewCommands['listRuntimeGitContributors']
  readonly getRuntimeGitUpstreamStatus: RuntimeGitSyncCommands['getRuntimeGitUpstreamStatus']
  readonly fetchRuntimeGit: RuntimeGitSyncCommands['fetchRuntimeGit']
  readonly syncRuntimeGitForkDefaultBranch: RuntimeGitSyncCommands['syncRuntimeGitForkDefaultBranch']
  readonly syncRuntimeLocalBaseBranch: RuntimeGitSyncCommands['syncRuntimeLocalBaseBranch']
  readonly undoRuntimeLocalBaseBranchSync: RuntimeGitSyncCommands['undoRuntimeLocalBaseBranchSync']
  readonly readRuntimeLocalBaseBranchSyncStatus: RuntimeGitSyncCommands['readRuntimeLocalBaseBranchSyncStatus']
  readonly pullRuntimeGit: RuntimeGitSyncCommands['pullRuntimeGit']
  readonly fastForwardRuntimeGit: RuntimeGitSyncCommands['fastForwardRuntimeGit']
  readonly rebaseRuntimeGitFromBase: RuntimeGitSyncCommands['rebaseRuntimeGitFromBase']
  readonly pushRuntimeGit: RuntimeGitSyncCommands['pushRuntimeGit']
  readonly commitRuntimeGit: RuntimeGitSyncCommands['commitRuntimeGit']
  readonly createRuntimeGitBranch: RuntimeGitSyncCommands['createRuntimeGitBranch']
  readonly cherryPickRuntimeGit: RuntimeGitSyncCommands['cherryPickRuntimeGit']
  readonly revertRuntimeGit: RuntimeGitSyncCommands['revertRuntimeGit']
  readonly sequencerAbortRuntimeGit: RuntimeGitSyncCommands['sequencerAbortRuntimeGit']
  readonly sequencerContinueRuntimeGit: RuntimeGitSyncCommands['sequencerContinueRuntimeGit']
  readonly completeRuntimeGitMerge: RuntimeGitSyncCommands['completeRuntimeGitMerge']
  readonly generateRuntimeCommitMessage: RuntimeGitGenerationCommands['generateRuntimeCommitMessage']
  readonly cancelRuntimeGenerateCommitMessage: RuntimeGitGenerationCommands['cancelRuntimeGenerateCommitMessage']
  readonly generateRuntimePullRequestFields: RuntimeGitGenerationCommands['generateRuntimePullRequestFields']
  readonly cancelRuntimeGeneratePullRequestFields: RuntimeGitGenerationCommands['cancelRuntimeGeneratePullRequestFields']
  readonly discoverRuntimeCommitMessageModels: RuntimeGitGenerationCommands['discoverRuntimeCommitMessageModels']
  readonly stageRuntimeGitPath: RuntimeGitStagingCommands['stageRuntimeGitPath']
  readonly stageRuntimeGitPathContent: RuntimeGitStagingCommands['stageRuntimeGitPathContent']
  readonly resolveRuntimeGitConflict: RuntimeGitStagingCommands['resolveRuntimeGitConflict']
  readonly unstageRuntimeGitPath: RuntimeGitStagingCommands['unstageRuntimeGitPath']
  readonly bulkStageRuntimeGitPaths: RuntimeGitStagingCommands['bulkStageRuntimeGitPaths']
  readonly bulkUnstageRuntimeGitPaths: RuntimeGitStagingCommands['bulkUnstageRuntimeGitPaths']
  readonly bulkDiscardRuntimeGitPaths: RuntimeGitStagingCommands['bulkDiscardRuntimeGitPaths']
  readonly discardRuntimeGitPath: RuntimeGitStagingCommands['discardRuntimeGitPath']

  constructor(host: RuntimeGitCommandHost) {
    const getStatus = lazyInstance(() =>
      import('./runtime-git-status-commands').then(
        ({ RuntimeGitStatusCommands: Ctor }) => new Ctor(host)
      )
    )
    const getDiff = lazyInstance(() =>
      import('./runtime-git-diff-commands').then(
        ({ RuntimeGitDiffCommands: Ctor }) => new Ctor(host)
      )
    )
    const getSync = lazyInstance(() =>
      import('./runtime-git-sync-commands').then(
        ({ RuntimeGitSyncCommands: Ctor }) => new Ctor(host)
      )
    )
    const getGeneration = lazyInstance(() =>
      import('./runtime-git-generation-commands').then(
        ({ RuntimeGitGenerationCommands: Ctor }) => new Ctor(host)
      )
    )
    const getStaging = lazyInstance(() =>
      import('./runtime-git-staging-commands').then(
        ({ RuntimeGitStagingCommands: Ctor }) => new Ctor(host)
      )
    )
    const getStash = lazyInstance(() =>
      import('./runtime-git-stash-commands').then(
        ({ RuntimeGitStashCommands: Ctor }) => new Ctor(host)
      )
    )
    const getTags = lazyInstance(() =>
      import('./runtime-git-tag-commands').then(({ RuntimeGitTagCommands: Ctor }) => new Ctor(host))
    )
    const getRemotes = lazyInstance(() =>
      import('./runtime-git-remote-commands').then(
        ({ RuntimeGitRemoteCommands: Ctor }) => new Ctor(host)
      )
    )
    const getRefActions = lazyInstance(() =>
      import('./runtime-git-ref-action-commands').then(
        ({ RuntimeGitRefActionCommands: Ctor }) => new Ctor(host)
      )
    )
    const getRepositoryViews = lazyInstance(() =>
      import('./runtime-git-repository-view-commands').then(
        ({ RuntimeGitRepositoryViewCommands: Ctor }) => new Ctor(host)
      )
    )
    const getRefWorkingTree = lazyInstance(() =>
      import('./runtime-git-ref-working-tree-commands').then(
        ({ RuntimeGitRefWorkingTreeCommands: Ctor }) => new Ctor(host)
      )
    )

    this.getRuntimeGitStatus = async (...args) => (await getStatus()).getRuntimeGitStatus(...args)
    this.getRuntimeGitSubmoduleStatus = async (...args) =>
      (await getStatus()).getRuntimeGitSubmoduleStatus(...args)
    this.runRuntimeGitUserAct = async <T>(selector: string, act: () => Promise<T>) =>
      (await getStatus()).runRuntimeGitUserAct(selector, act)
    this.checkRuntimeGitIgnoredPaths = async (...args) =>
      (await getStatus()).checkRuntimeGitIgnoredPaths(...args)
    this.getRuntimeGitRefs = async (...args) => (await getStatus()).getRuntimeGitRefs(...args)
    this.searchRuntimeGitRemoteRefs = async (...args) =>
      (await getStatus()).searchRuntimeGitRemoteRefs(...args)
    this.getRuntimeGitHistory = async (...args) => (await getStatus()).getRuntimeGitHistory(...args)
    this.getRuntimeGitConflictOperation = async (...args) =>
      (await getStatus()).getRuntimeGitConflictOperation(...args)
    this.getRuntimeGitMutationInFlight = async (...args) =>
      (await getStatus()).getRuntimeGitMutationInFlight(...args)
    this.readRuntimeWorktreeAtRiskLocalFiles = async (...args) =>
      (await getStatus()).readRuntimeWorktreeAtRiskLocalFiles(...args)
    this.switchRuntimeGitBranch = async (...args) =>
      (await getStatus()).switchRuntimeGitBranch(...args)
    this.checkoutRuntimeGitBranch = async (...args) =>
      (await getStatus()).checkoutRuntimeGitBranch(...args)
    this.listRuntimeGitLocalBranches = async (...args) =>
      (await getStatus()).listRuntimeGitLocalBranches(...args)

    this.getRuntimeGitDiff = async (...args) => (await getDiff()).getRuntimeGitDiff(...args)
    this.getRuntimeGitBranchCompare = async (...args) =>
      (await getDiff()).getRuntimeGitBranchCompare(...args)
    this.getRuntimeGitCommitCompare = async (...args) =>
      (await getDiff()).getRuntimeGitCommitCompare(...args)
    this.getRuntimeGitBranchDiff = async (...args) =>
      (await getDiff()).getRuntimeGitBranchDiff(...args)
    this.getRuntimeGitCommitDiff = async (...args) =>
      (await getDiff()).getRuntimeGitCommitDiff(...args)
    this.getRuntimeGitRemoteFileUrl = async (...args) =>
      (await getDiff()).getRuntimeGitRemoteFileUrl(...args)
    this.getRuntimeGitRemoteCommitUrl = async (...args) =>
      (await getDiff()).getRuntimeGitRemoteCommitUrl(...args)
    this.getRuntimeGitCommitLineDiff = async (...args) =>
      (await getDiff()).getRuntimeGitCommitLineDiff(...args)
    this.getRuntimeGitBlame = async (...args) => (await getDiff()).getRuntimeGitBlame(...args)

    this.abortRuntimeGitMerge = async (...args) => (await getSync()).abortRuntimeGitMerge(...args)
    this.abortRuntimeGitRebase = async (...args) => (await getSync()).abortRuntimeGitRebase(...args)
    this.continueRuntimeGitRebase = async (...args) =>
      (await getSync()).continueRuntimeGitRebase(...args)
    this.readRuntimeGitRebaseAutoStash = async (...args) =>
      (await getSync()).readRuntimeGitRebaseAutoStash(...args)
    this.runRuntimeGitSubmoduleAction = async (...args) =>
      (await getSync()).runRuntimeGitSubmoduleAction(...args)
    this.listRuntimeGitStashes = async (...args) =>
      (await getStash()).listRuntimeGitStashes(...args)
    this.createRuntimeGitStash = async (...args) =>
      (await getStash()).createRuntimeGitStash(...args)
    this.applyRuntimeGitStash = async (...args) => (await getStash()).applyRuntimeGitStash(...args)
    this.dropRuntimeGitStash = async (...args) => (await getStash()).dropRuntimeGitStash(...args)
    this.dropRuntimeGitStashes = async (...args) =>
      (await getStash()).dropRuntimeGitStashes(...args)
    this.listRuntimeGitTags = async (...args) => (await getTags()).listRuntimeGitTags(...args)
    this.createRuntimeGitTag = async (...args) => (await getTags()).createRuntimeGitTag(...args)
    this.deleteRuntimeGitTag = async (...args) => (await getTags()).deleteRuntimeGitTag(...args)
    this.listRuntimeGitRemotes = async (...args) =>
      (await getRemotes()).listRuntimeGitRemotes(...args)
    this.addRuntimeGitRemote = async (...args) => (await getRemotes()).addRuntimeGitRemote(...args)
    this.removeRuntimeGitRemote = async (...args) =>
      (await getRemotes()).removeRuntimeGitRemote(...args)
    this.fetchRuntimeGitRemote = async (...args) =>
      (await getRemotes()).fetchRuntimeGitRemote(...args)
    this.pruneRuntimeGitRemote = async (...args) =>
      (await getRemotes()).pruneRuntimeGitRemote(...args)
    this.pushRuntimeGitRef = async (...args) => (await getRemotes()).pushRuntimeGitRef(...args)
    this.deleteRuntimeGitRemoteRef = async (...args) =>
      (await getRemotes()).deleteRuntimeGitRemoteRef(...args)
    this.fastForwardRuntimeGitBranch = async (...args) =>
      (await getRemotes()).fastForwardRuntimeGitBranch(...args)
    this.pushRuntimeGitCommit = async (...args) =>
      (await getRemotes()).pushRuntimeGitCommit(...args)
    this.getRuntimeGitRefWorkingTreeChanges = async (...args) =>
      (await getRefWorkingTree()).getRuntimeGitRefWorkingTreeChanges(...args)
    this.getRuntimeGitRefWorkingTreeDiff = async (...args) =>
      (await getRefWorkingTree()).getRuntimeGitRefWorkingTreeDiff(...args)
    this.undoRuntimeGitCommit = async (...args) =>
      (await getRefActions()).undoRuntimeGitCommit(...args)
    this.resetRuntimeGit = async (...args) => (await getRefActions()).resetRuntimeGit(...args)
    this.mergeRuntimeGitRef = async (...args) => (await getRefActions()).mergeRuntimeGitRef(...args)
    this.rebaseRuntimeGitOntoRef = async (...args) =>
      (await getRefActions()).rebaseRuntimeGitOntoRef(...args)
    this.deleteRuntimeGitBranch = async (...args) =>
      (await getRefActions()).deleteRuntimeGitBranch(...args)
    this.renameRuntimeGitBranch = async (...args) =>
      (await getRefActions()).renameRuntimeGitBranch(...args)
    this.listRuntimeGitWorktrees = async (...args) =>
      (await getRepositoryViews()).listRuntimeGitWorktrees(...args)
    this.listRuntimeGitContributors = async (...args) =>
      (await getRepositoryViews()).listRuntimeGitContributors(...args)
    this.getRuntimeGitUpstreamStatus = async (...args) =>
      (await getSync()).getRuntimeGitUpstreamStatus(...args)
    this.fetchRuntimeGit = async (...args) => (await getSync()).fetchRuntimeGit(...args)
    this.syncRuntimeGitForkDefaultBranch = async (...args) =>
      (await getSync()).syncRuntimeGitForkDefaultBranch(...args)
    this.syncRuntimeLocalBaseBranch = async (...args) =>
      (await getSync()).syncRuntimeLocalBaseBranch(...args)
    this.undoRuntimeLocalBaseBranchSync = async (...args) =>
      (await getSync()).undoRuntimeLocalBaseBranchSync(...args)
    this.readRuntimeLocalBaseBranchSyncStatus = async (...args) =>
      (await getSync()).readRuntimeLocalBaseBranchSyncStatus(...args)
    this.pullRuntimeGit = async (...args) => (await getSync()).pullRuntimeGit(...args)
    this.fastForwardRuntimeGit = async (...args) => (await getSync()).fastForwardRuntimeGit(...args)
    this.rebaseRuntimeGitFromBase = async (...args) =>
      (await getSync()).rebaseRuntimeGitFromBase(...args)
    this.pushRuntimeGit = async (...args) => (await getSync()).pushRuntimeGit(...args)
    this.commitRuntimeGit = async (...args) => (await getSync()).commitRuntimeGit(...args)
    this.createRuntimeGitBranch = async (...args) =>
      (await getSync()).createRuntimeGitBranch(...args)
    this.cherryPickRuntimeGit = async (...args) => (await getSync()).cherryPickRuntimeGit(...args)
    this.revertRuntimeGit = async (...args) => (await getSync()).revertRuntimeGit(...args)
    this.sequencerAbortRuntimeGit = async (...args) =>
      (await getSync()).sequencerAbortRuntimeGit(...args)
    this.sequencerContinueRuntimeGit = async (...args) =>
      (await getSync()).sequencerContinueRuntimeGit(...args)
    this.completeRuntimeGitMerge = async (...args) =>
      (await getSync()).completeRuntimeGitMerge(...args)

    this.generateRuntimeCommitMessage = async (...args) =>
      (await getGeneration()).generateRuntimeCommitMessage(...args)
    this.cancelRuntimeGenerateCommitMessage = async (...args) =>
      (await getGeneration()).cancelRuntimeGenerateCommitMessage(...args)
    this.generateRuntimePullRequestFields = async (...args) =>
      (await getGeneration()).generateRuntimePullRequestFields(...args)
    this.cancelRuntimeGeneratePullRequestFields = async (...args) =>
      (await getGeneration()).cancelRuntimeGeneratePullRequestFields(...args)
    this.discoverRuntimeCommitMessageModels = async (...args) =>
      (await getGeneration()).discoverRuntimeCommitMessageModels(...args)

    this.stageRuntimeGitPath = async (...args) => (await getStaging()).stageRuntimeGitPath(...args)
    this.stageRuntimeGitPathContent = async (...args) =>
      (await getStaging()).stageRuntimeGitPathContent(...args)
    this.resolveRuntimeGitConflict = async (...args) =>
      (await getStaging()).resolveRuntimeGitConflict(...args)
    this.unstageRuntimeGitPath = async (...args) =>
      (await getStaging()).unstageRuntimeGitPath(...args)
    this.bulkStageRuntimeGitPaths = async (...args) =>
      (await getStaging()).bulkStageRuntimeGitPaths(...args)
    this.bulkUnstageRuntimeGitPaths = async (...args) =>
      (await getStaging()).bulkUnstageRuntimeGitPaths(...args)
    this.bulkDiscardRuntimeGitPaths = async (...args) =>
      (await getStaging()).bulkDiscardRuntimeGitPaths(...args)
    this.discardRuntimeGitPath = async (...args) =>
      (await getStaging()).discardRuntimeGitPath(...args)
  }
}
