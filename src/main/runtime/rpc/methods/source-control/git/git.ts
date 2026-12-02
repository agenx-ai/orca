import { GIT_STATUS_METHODS } from './git-status-methods'
import { GIT_COMMIT_ACTION_METHODS } from './git-commit-action-methods'
import { defineMethod } from '../../../core'
import { GIT_COMMIT_MESSAGE_GENERATION_METHODS } from './git-commit-message-generation-methods'
import { GIT_BRANCH_METHODS } from './git-branch-methods'
import { GIT_RECOVERY_METHODS } from './git-recovery-methods'
import { GIT_STASH_METHODS } from './git-stash-methods'
import { GIT_TAG_METHODS } from './git-tag-methods'
import { GIT_REMOTE_METHODS } from './git-remote-methods'
import { GIT_REF_ACTION_METHODS } from './git-ref-action-methods'
import { GIT_REPOSITORY_VIEW_METHODS } from './git-repository-view-methods'
import { GIT_DIFF_METHODS } from './git-diff-methods'
import { GIT_REF_WORKING_TREE_METHODS } from './git-ref-working-tree-methods'
import {
  cancelSubmoduleActionTask,
  readSubmoduleActionTaskProgress,
  startSubmoduleActionTask
} from './submodule-action-tasks'
import {
  GitBranchCompare,
  GitBulkPaths,
  GitBulkStage,
  GitCheckIgnored,
  GitCheckout,
  GitCommit,
  GitCommitCompare,
  GitFilePath,
  GitResolveConflict,
  GitStageContent,
  GitForkSync,
  GitHistory,
  GitRefs,
  GitPush,
  GitRebaseFromBase,
  GitRemoteCommitUrl,
  GitRemoteFileUrl,
  GitSubmoduleActionParams,
  GitSubmoduleTaskParams,
  GitTargetedRemote,
  WorktreeSelector
} from '../../../../../../shared/rpc-contract/source-control/git-params'

export const GIT_METHODS = [
  ...GIT_STATUS_METHODS,
  defineMethod({
    name: 'git.checkIgnored',
    permission: 'workspace',
    params: GitCheckIgnored,
    handler: async (params, { runtime }) =>
      runtime.checkRuntimeGitIgnoredPaths(params.worktree, params.paths)
  }),
  defineMethod({
    name: 'git.refs',
    permission: 'workspace',
    params: GitRefs,
    handler: async (params, { runtime }) => runtime.getRuntimeGitRefs(params.worktree, params.query)
  }),
  defineMethod({
    name: 'git.history',
    permission: 'workspace',
    params: GitHistory,
    handler: async (params, { runtime }) =>
      runtime.getRuntimeGitHistory(params.worktree, {
        limit: params.limit,
        baseRef: params.baseRef,
        branchOnly: params.branchOnly,
        branchListOnly: params.branchListOnly,
        refs: params.refs,
        historyToken: params.historyToken,
        skip: params.skip,
        path: params.path,
        follow: params.follow,
        author: params.author,
        authorExact: params.authorExact
      })
  }),
  ...GIT_RECOVERY_METHODS,
  defineMethod({
    name: 'git.submoduleAction',
    permission: 'workspace',
    params: GitSubmoduleActionParams,
    handler: async (params, { runtime }) =>
      runtime.runRuntimeGitSubmoduleAction(params.worktree, params.action)
  }),
  defineMethod({
    name: 'git.submoduleActionStart',
    permission: 'workspace',
    params: GitSubmoduleActionParams,
    handler: async (params, { runtime }) => ({
      taskId: startSubmoduleActionTask({
        worktreeSelector: params.worktree,
        action: params.action,
        run: ({ signal, onStderr }) =>
          runtime.runRuntimeGitSubmoduleAction(params.worktree, params.action, {
            signal,
            onStderr
          })
      })
    })
  }),
  defineMethod({
    name: 'git.submoduleActionProgress',
    permission: 'workspace',
    params: GitSubmoduleTaskParams,
    handler: async (params) => readSubmoduleActionTaskProgress(params.worktree, params.taskId)
  }),
  defineMethod({
    name: 'git.submoduleActionCancel',
    permission: 'workspace',
    params: GitSubmoduleTaskParams,
    handler: async (params) => ({
      cancelled: cancelSubmoduleActionTask(params.worktree, params.taskId)
    })
  }),
  ...GIT_STASH_METHODS,
  ...GIT_TAG_METHODS,
  ...GIT_REMOTE_METHODS,
  ...GIT_REF_ACTION_METHODS,
  ...GIT_REPOSITORY_VIEW_METHODS,
  ...GIT_COMMIT_ACTION_METHODS,
  defineMethod({
    name: 'git.checkout',
    permission: 'workspace',
    params: GitCheckout,
    handler: async (params, { runtime }) =>
      runtime.checkoutRuntimeGitBranch(params.worktree, params.branch, params.detached)
  }),
  defineMethod({
    name: 'git.localBranches',
    permission: 'workspace',
    params: WorktreeSelector,
    handler: async (params, { runtime }) => runtime.listRuntimeGitLocalBranches(params.worktree)
  }),
  ...GIT_BRANCH_METHODS,
  ...GIT_DIFF_METHODS,
  ...GIT_REF_WORKING_TREE_METHODS,
  defineMethod({
    name: 'git.branchCompare',
    permission: 'workspace',
    params: GitBranchCompare,
    handler: async (params, { runtime }) =>
      runtime.getRuntimeGitBranchCompare(
        params.worktree,
        params.baseRef,
        params.admissionTier,
        params.headRef
      )
  }),
  defineMethod({
    name: 'git.commitCompare',
    permission: 'workspace',
    params: GitCommitCompare,
    handler: async (params, { runtime }) =>
      runtime.getRuntimeGitCommitCompare(params.worktree, params.commitId)
  }),
  defineMethod({
    name: 'git.upstreamStatus',
    permission: 'workspace',
    params: GitTargetedRemote,
    handler: async (params, { runtime }) =>
      params.pushTarget === undefined
        ? runtime.getRuntimeGitUpstreamStatus(params.worktree)
        : runtime.getRuntimeGitUpstreamStatus(params.worktree, params.pushTarget)
  }),
  defineMethod({
    name: 'git.fetch',
    permission: 'workspace',
    params: GitTargetedRemote,
    handler: async (params, { runtime }) =>
      params.pushTarget === undefined
        ? runtime.fetchRuntimeGit(params.worktree)
        : runtime.fetchRuntimeGit(params.worktree, params.pushTarget)
  }),
  defineMethod({
    name: 'git.forkSync',
    permission: 'workspace',
    params: GitForkSync,
    handler: async (params, { runtime }) =>
      runtime.syncRuntimeGitForkDefaultBranch(params.worktree, params.expectedUpstream)
  }),
  defineMethod({
    name: 'git.pull',
    permission: 'workspace',
    params: GitTargetedRemote,
    handler: async (params, { runtime }) =>
      params.pushTarget === undefined
        ? runtime.pullRuntimeGit(params.worktree)
        : runtime.pullRuntimeGit(params.worktree, params.pushTarget)
  }),
  defineMethod({
    name: 'git.fastForward',
    permission: 'workspace',
    params: GitTargetedRemote,
    handler: async (params, { runtime }) =>
      params.pushTarget === undefined
        ? runtime.fastForwardRuntimeGit(params.worktree)
        : runtime.fastForwardRuntimeGit(params.worktree, params.pushTarget)
  }),
  defineMethod({
    name: 'git.rebaseFromBase',
    permission: 'workspace',
    params: GitRebaseFromBase,
    handler: async (params, { runtime }) =>
      runtime.rebaseRuntimeGitFromBase(params.worktree, params.baseRef)
  }),
  defineMethod({
    name: 'git.push',
    permission: 'workspace',
    params: GitPush,
    handler: async (params, { runtime }) =>
      runtime.pushRuntimeGit(
        params.worktree,
        params.publish,
        params.pushTarget,
        params.forceWithLease
      )
  }),
  defineMethod({
    name: 'git.commit',
    permission: 'workspace',
    params: GitCommit,
    handler: async (params, { runtime }) =>
      runtime.commitRuntimeGit(params.worktree, params.message, { amend: params.amend })
  }),
  ...GIT_COMMIT_MESSAGE_GENERATION_METHODS,
  defineMethod({
    name: 'git.stage',
    permission: 'workspace',
    params: GitFilePath,
    handler: async (params, { runtime }) =>
      runtime.stageRuntimeGitPath(params.worktree, params.filePath)
  }),
  defineMethod({
    name: 'git.stageContent',
    permission: 'workspace',
    params: GitStageContent,
    handler: async (params, { runtime }) =>
      runtime.stageRuntimeGitPathContent(params.worktree, params.filePath, params.content)
  }),
  defineMethod({
    name: 'git.bulkStage',
    permission: 'workspace',
    params: GitBulkStage,
    handler: async (params, { runtime }) =>
      runtime.bulkStageRuntimeGitPaths(params.worktree, params.filePaths, params.scope)
  }),
  defineMethod({
    name: 'git.resolveConflict',
    permission: 'workspace',
    params: GitResolveConflict,
    handler: async (params, { runtime }) =>
      runtime.resolveRuntimeGitConflict(params.worktree, params.filePath, params.resolution)
  }),
  defineMethod({
    name: 'git.unstage',
    permission: 'workspace',
    params: GitFilePath,
    handler: async (params, { runtime }) =>
      runtime.unstageRuntimeGitPath(params.worktree, params.filePath)
  }),
  defineMethod({
    name: 'git.bulkUnstage',
    permission: 'workspace',
    params: GitBulkPaths,
    handler: async (params, { runtime }) =>
      runtime.bulkUnstageRuntimeGitPaths(params.worktree, params.filePaths)
  }),
  defineMethod({
    name: 'git.discard',
    permission: 'workspace',
    params: GitFilePath,
    handler: async (params, { runtime }) =>
      runtime.discardRuntimeGitPath(params.worktree, params.filePath)
  }),
  defineMethod({
    name: 'git.bulkDiscard',
    permission: 'workspace',
    params: GitBulkPaths,
    handler: async (params, { runtime }) =>
      runtime.bulkDiscardRuntimeGitPaths(params.worktree, params.filePaths)
  }),
  defineMethod({
    name: 'git.remoteFileUrl',
    permission: 'workspace',
    params: GitRemoteFileUrl,
    handler: async (params, { runtime }) =>
      runtime.getRuntimeGitRemoteFileUrl(
        params.worktree,
        params.relativePath,
        params.line,
        params.endLine
      )
  }),
  defineMethod({
    name: 'git.remoteCommitUrl',
    permission: 'workspace',
    params: GitRemoteCommitUrl,
    handler: async (params, { runtime }) =>
      runtime.getRuntimeGitRemoteCommitUrl(params.worktree, params.sha)
  })
]
