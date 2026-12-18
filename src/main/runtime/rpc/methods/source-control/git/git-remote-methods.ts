import { defineMethod } from '../../../core'
import { WorktreeSelector } from '../../../../../../shared/rpc-contract/source-control/git-params'
import {
  GitRemoteAdd,
  GitRemoteNameParams
} from '../../../../../../shared/rpc-contract/source-control/git-remote-params'
import {
  GitBranchFastForward,
  GitPushRef,
  GitPushToCommit,
  GitRemoteRefDelete
} from '../../../../../../shared/rpc-contract/source-control/git-ref-action-params'

export const GIT_REMOTE_METHODS = [
  defineMethod({
    name: 'git.remoteList',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeSelector,
    handler: async (params, { runtime }) => runtime.listRuntimeGitRemotes(params.worktree)
  }),
  defineMethod({
    name: 'git.remoteAdd',
    permission: 'workspace',
    share: 'not-shared',
    params: GitRemoteAdd,
    handler: async (params, { runtime }) =>
      runtime.addRuntimeGitRemote(params.worktree, params.name, params.url)
  }),
  defineMethod({
    name: 'git.remoteRemove',
    permission: 'workspace',
    share: 'not-shared',
    params: GitRemoteNameParams,
    handler: async (params, { runtime }) =>
      runtime.removeRuntimeGitRemote(params.worktree, params.name)
  }),
  defineMethod({
    name: 'git.remoteFetch',
    permission: 'workspace',
    share: 'not-shared',
    params: GitRemoteNameParams,
    handler: async (params, { runtime }) =>
      runtime.fetchRuntimeGitRemote(params.worktree, params.name)
  }),
  defineMethod({
    name: 'git.remotePrune',
    permission: 'workspace',
    share: 'not-shared',
    params: GitRemoteNameParams,
    handler: async (params, { runtime }) =>
      runtime.pruneRuntimeGitRemote(params.worktree, params.name)
  }),
  defineMethod({
    name: 'git.pushRef',
    permission: 'workspace',
    share: 'not-shared',
    params: GitPushRef,
    handler: async (params, { runtime }) =>
      runtime.pushRuntimeGitRef(params.worktree, params.remote, params.ref, params.setUpstream)
  }),
  defineMethod({
    name: 'git.remoteRefDelete',
    permission: 'workspace',
    share: 'not-shared',
    params: GitRemoteRefDelete,
    handler: async (params, { runtime }) =>
      runtime.deleteRuntimeGitRemoteRef(params.worktree, params.remote, params.ref)
  }),
  defineMethod({
    name: 'git.branchFastForward',
    permission: 'workspace',
    share: 'not-shared',
    params: GitBranchFastForward,
    handler: async ({ worktree, remote, remoteBranch, branch }, { runtime }) =>
      runtime.fastForwardRuntimeGitBranch(worktree, {
        remote,
        remoteBranch,
        ...(branch === undefined ? {} : { branch })
      })
  }),
  defineMethod({
    name: 'git.pushToCommit',
    permission: 'workspace',
    share: 'not-shared',
    params: GitPushToCommit,
    handler: async ({ worktree, remote, commitId, remoteBranch }, { runtime }) =>
      runtime.pushRuntimeGitCommit(worktree, { remote, commitId, remoteBranch })
  })
]
