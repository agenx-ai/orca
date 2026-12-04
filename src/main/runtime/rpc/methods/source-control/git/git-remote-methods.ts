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
    params: WorktreeSelector,
    handler: async (params, { runtime }) => runtime.listRuntimeGitRemotes(params.worktree)
  }),
  defineMethod({
    name: 'git.remoteAdd',
    permission: 'workspace',
    params: GitRemoteAdd,
    handler: async (params, { runtime }) =>
      runtime.addRuntimeGitRemote(params.worktree, params.name, params.url)
  }),
  defineMethod({
    name: 'git.remoteRemove',
    permission: 'workspace',
    params: GitRemoteNameParams,
    handler: async (params, { runtime }) =>
      runtime.removeRuntimeGitRemote(params.worktree, params.name)
  }),
  defineMethod({
    name: 'git.remoteFetch',
    permission: 'workspace',
    params: GitRemoteNameParams,
    handler: async (params, { runtime }) =>
      runtime.fetchRuntimeGitRemote(params.worktree, params.name)
  }),
  defineMethod({
    name: 'git.remotePrune',
    permission: 'workspace',
    params: GitRemoteNameParams,
    handler: async (params, { runtime }) =>
      runtime.pruneRuntimeGitRemote(params.worktree, params.name)
  }),
  defineMethod({
    name: 'git.pushRef',
    permission: 'workspace',
    params: GitPushRef,
    handler: async (params, { runtime }) =>
      runtime.pushRuntimeGitRef(params.worktree, params.remote, params.ref, params.setUpstream)
  }),
  defineMethod({
    name: 'git.remoteRefDelete',
    permission: 'workspace',
    params: GitRemoteRefDelete,
    handler: async (params, { runtime }) =>
      runtime.deleteRuntimeGitRemoteRef(params.worktree, params.remote, params.ref)
  }),
  defineMethod({
    name: 'git.branchFastForward',
    permission: 'workspace',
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
    params: GitPushToCommit,
    handler: async ({ worktree, remote, commitId, remoteBranch }, { runtime }) =>
      runtime.pushRuntimeGitCommit(worktree, { remote, commitId, remoteBranch })
  })
]
