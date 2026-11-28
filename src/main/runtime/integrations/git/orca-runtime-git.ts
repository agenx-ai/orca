import { RuntimeGitDiffCommands } from './runtime-git-diff-commands'
import { RuntimeGitGenerationCommands } from './runtime-git-generation-commands'
import { RuntimeGitStagingCommands } from './runtime-git-staging-commands'
import { RuntimeGitStatusCommands } from './runtime-git-status-commands'
import { RuntimeGitSyncCommands } from './runtime-git-sync-commands'
import { RuntimeGitStashCommands } from './runtime-git-stash-commands'
import { RuntimeGitTagCommands } from './runtime-git-tag-commands'
import { RuntimeGitRemoteCommands } from './runtime-git-remote-commands'
import { RuntimeGitRefActionCommands } from './runtime-git-ref-action-commands'
import { RuntimeGitRepositoryViewCommands } from './runtime-git-repository-view-commands'
import { RuntimeGitRefWorkingTreeCommands } from './runtime-git-ref-working-tree-commands'
import type { RuntimeGitCommandHost } from './runtime-git-command-target'

export class RuntimeGitCommands {
  readonly getRuntimeGitStatus: RuntimeGitStatusCommands['getRuntimeGitStatus']
  readonly getRuntimeGitSubmoduleStatus: RuntimeGitStatusCommands['getRuntimeGitSubmoduleStatus']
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
  readonly resolveRuntimeGitConflict: RuntimeGitStagingCommands['resolveRuntimeGitConflict']
  readonly unstageRuntimeGitPath: RuntimeGitStagingCommands['unstageRuntimeGitPath']
  readonly bulkStageRuntimeGitPaths: RuntimeGitStagingCommands['bulkStageRuntimeGitPaths']
  readonly bulkUnstageRuntimeGitPaths: RuntimeGitStagingCommands['bulkUnstageRuntimeGitPaths']
  readonly bulkDiscardRuntimeGitPaths: RuntimeGitStagingCommands['bulkDiscardRuntimeGitPaths']
  readonly discardRuntimeGitPath: RuntimeGitStagingCommands['discardRuntimeGitPath']

  constructor(host: RuntimeGitCommandHost) {
    const status = new RuntimeGitStatusCommands(host)
    const diff = new RuntimeGitDiffCommands(host)
    const sync = new RuntimeGitSyncCommands(host)
    const generation = new RuntimeGitGenerationCommands(host)
    const staging = new RuntimeGitStagingCommands(host)
    const stash = new RuntimeGitStashCommands(host)
    const tags = new RuntimeGitTagCommands(host)
    const remotes = new RuntimeGitRemoteCommands(host)
    const refActions = new RuntimeGitRefActionCommands(host)
    const repositoryViews = new RuntimeGitRepositoryViewCommands(host)
    const refWorkingTree = new RuntimeGitRefWorkingTreeCommands(host)

    this.getRuntimeGitStatus = status.getRuntimeGitStatus.bind(status)
    this.getRuntimeGitSubmoduleStatus = status.getRuntimeGitSubmoduleStatus.bind(status)
    this.checkRuntimeGitIgnoredPaths = status.checkRuntimeGitIgnoredPaths.bind(status)
    this.getRuntimeGitRefs = status.getRuntimeGitRefs.bind(status)
    this.searchRuntimeGitRemoteRefs = status.searchRuntimeGitRemoteRefs.bind(status)
    this.getRuntimeGitHistory = status.getRuntimeGitHistory.bind(status)
    this.getRuntimeGitConflictOperation = status.getRuntimeGitConflictOperation.bind(status)
    this.getRuntimeGitMutationInFlight = status.getRuntimeGitMutationInFlight.bind(status)
    this.readRuntimeWorktreeAtRiskLocalFiles =
      status.readRuntimeWorktreeAtRiskLocalFiles.bind(status)
    this.switchRuntimeGitBranch = status.switchRuntimeGitBranch.bind(status)
    this.checkoutRuntimeGitBranch = status.checkoutRuntimeGitBranch.bind(status)
    this.listRuntimeGitLocalBranches = status.listRuntimeGitLocalBranches.bind(status)
    this.getRuntimeGitDiff = diff.getRuntimeGitDiff.bind(diff)
    this.getRuntimeGitBranchCompare = diff.getRuntimeGitBranchCompare.bind(diff)
    this.getRuntimeGitCommitCompare = diff.getRuntimeGitCommitCompare.bind(diff)
    this.getRuntimeGitBranchDiff = diff.getRuntimeGitBranchDiff.bind(diff)
    this.getRuntimeGitCommitDiff = diff.getRuntimeGitCommitDiff.bind(diff)
    this.getRuntimeGitRemoteFileUrl = diff.getRuntimeGitRemoteFileUrl.bind(diff)
    this.getRuntimeGitRemoteCommitUrl = diff.getRuntimeGitRemoteCommitUrl.bind(diff)
    this.getRuntimeGitCommitLineDiff = diff.getRuntimeGitCommitLineDiff.bind(diff)
    this.getRuntimeGitBlame = diff.getRuntimeGitBlame.bind(diff)
    this.abortRuntimeGitMerge = sync.abortRuntimeGitMerge.bind(sync)
    this.abortRuntimeGitRebase = sync.abortRuntimeGitRebase.bind(sync)
    this.runRuntimeGitSubmoduleAction = sync.runRuntimeGitSubmoduleAction.bind(sync)
    this.listRuntimeGitStashes = stash.listRuntimeGitStashes.bind(stash)
    this.createRuntimeGitStash = stash.createRuntimeGitStash.bind(stash)
    this.applyRuntimeGitStash = stash.applyRuntimeGitStash.bind(stash)
    this.dropRuntimeGitStash = stash.dropRuntimeGitStash.bind(stash)
    this.dropRuntimeGitStashes = stash.dropRuntimeGitStashes.bind(stash)
    this.listRuntimeGitTags = tags.listRuntimeGitTags.bind(tags)
    this.createRuntimeGitTag = tags.createRuntimeGitTag.bind(tags)
    this.deleteRuntimeGitTag = tags.deleteRuntimeGitTag.bind(tags)
    this.listRuntimeGitRemotes = remotes.listRuntimeGitRemotes.bind(remotes)
    this.addRuntimeGitRemote = remotes.addRuntimeGitRemote.bind(remotes)
    this.removeRuntimeGitRemote = remotes.removeRuntimeGitRemote.bind(remotes)
    this.fetchRuntimeGitRemote = remotes.fetchRuntimeGitRemote.bind(remotes)
    this.pruneRuntimeGitRemote = remotes.pruneRuntimeGitRemote.bind(remotes)
    this.pushRuntimeGitRef = remotes.pushRuntimeGitRef.bind(remotes)
    this.deleteRuntimeGitRemoteRef = remotes.deleteRuntimeGitRemoteRef.bind(remotes)
    this.fastForwardRuntimeGitBranch = remotes.fastForwardRuntimeGitBranch.bind(remotes)
    this.pushRuntimeGitCommit = remotes.pushRuntimeGitCommit.bind(remotes)
    this.getRuntimeGitRefWorkingTreeChanges =
      refWorkingTree.getRuntimeGitRefWorkingTreeChanges.bind(refWorkingTree)
    this.getRuntimeGitRefWorkingTreeDiff =
      refWorkingTree.getRuntimeGitRefWorkingTreeDiff.bind(refWorkingTree)
    this.undoRuntimeGitCommit = refActions.undoRuntimeGitCommit.bind(refActions)
    this.resetRuntimeGit = refActions.resetRuntimeGit.bind(refActions)
    this.mergeRuntimeGitRef = refActions.mergeRuntimeGitRef.bind(refActions)
    this.rebaseRuntimeGitOntoRef = refActions.rebaseRuntimeGitOntoRef.bind(refActions)
    this.deleteRuntimeGitBranch = refActions.deleteRuntimeGitBranch.bind(refActions)
    this.renameRuntimeGitBranch = refActions.renameRuntimeGitBranch.bind(refActions)
    this.listRuntimeGitWorktrees = repositoryViews.listRuntimeGitWorktrees.bind(repositoryViews)
    this.listRuntimeGitContributors =
      repositoryViews.listRuntimeGitContributors.bind(repositoryViews)
    this.getRuntimeGitUpstreamStatus = sync.getRuntimeGitUpstreamStatus.bind(sync)
    this.fetchRuntimeGit = sync.fetchRuntimeGit.bind(sync)
    this.syncRuntimeGitForkDefaultBranch = sync.syncRuntimeGitForkDefaultBranch.bind(sync)
    this.pullRuntimeGit = sync.pullRuntimeGit.bind(sync)
    this.fastForwardRuntimeGit = sync.fastForwardRuntimeGit.bind(sync)
    this.rebaseRuntimeGitFromBase = sync.rebaseRuntimeGitFromBase.bind(sync)
    this.pushRuntimeGit = sync.pushRuntimeGit.bind(sync)
    this.commitRuntimeGit = sync.commitRuntimeGit.bind(sync)
    this.createRuntimeGitBranch = sync.createRuntimeGitBranch.bind(sync)
    this.cherryPickRuntimeGit = sync.cherryPickRuntimeGit.bind(sync)
    this.revertRuntimeGit = sync.revertRuntimeGit.bind(sync)
    this.sequencerAbortRuntimeGit = sync.sequencerAbortRuntimeGit.bind(sync)
    this.sequencerContinueRuntimeGit = sync.sequencerContinueRuntimeGit.bind(sync)
    this.completeRuntimeGitMerge = sync.completeRuntimeGitMerge.bind(sync)
    this.generateRuntimeCommitMessage = generation.generateRuntimeCommitMessage.bind(generation)
    this.cancelRuntimeGenerateCommitMessage =
      generation.cancelRuntimeGenerateCommitMessage.bind(generation)
    this.generateRuntimePullRequestFields =
      generation.generateRuntimePullRequestFields.bind(generation)
    this.cancelRuntimeGeneratePullRequestFields =
      generation.cancelRuntimeGeneratePullRequestFields.bind(generation)
    this.discoverRuntimeCommitMessageModels =
      generation.discoverRuntimeCommitMessageModels.bind(generation)
    this.stageRuntimeGitPath = staging.stageRuntimeGitPath.bind(staging)
    this.resolveRuntimeGitConflict = staging.resolveRuntimeGitConflict.bind(staging)
    this.unstageRuntimeGitPath = staging.unstageRuntimeGitPath.bind(staging)
    this.bulkStageRuntimeGitPaths = staging.bulkStageRuntimeGitPaths.bind(staging)
    this.bulkUnstageRuntimeGitPaths = staging.bulkUnstageRuntimeGitPaths.bind(staging)
    this.bulkDiscardRuntimeGitPaths = staging.bulkDiscardRuntimeGitPaths.bind(staging)
    this.discardRuntimeGitPath = staging.discardRuntimeGitPath.bind(staging)
  }
}
