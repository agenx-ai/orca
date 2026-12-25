import {
  GitBranchDelete,
  GitBranchRename,
  GitIntegrateRef,
  GitReset,
  GitUndoCommit
} from '../../../../../../shared/rpc-contract/source-control/git-ref-action-params'
import { defineGitUserActMethod } from './git-user-act-method'

export const GIT_REF_ACTION_METHODS = [
  defineGitUserActMethod({
    name: 'git.undoCommit',
    permission: 'workspace',
    share: 'not-shared',
    params: GitUndoCommit,
    handler: async (params, { runtime }) =>
      runtime.undoRuntimeGitCommit(params.worktree, params.commitId)
  }),
  defineGitUserActMethod({
    name: 'git.reset',
    permission: 'workspace',
    share: 'not-shared',
    params: GitReset,
    handler: async (params, { runtime }) =>
      runtime.resetRuntimeGit(params.worktree, params.commitId, params.mode)
  }),
  defineGitUserActMethod({
    name: 'git.merge',
    permission: 'workspace',
    share: 'not-shared',
    params: GitIntegrateRef,
    handler: async (params, { runtime }) => runtime.mergeRuntimeGitRef(params.worktree, params.ref)
  }),
  defineGitUserActMethod({
    name: 'git.rebase',
    permission: 'workspace',
    share: 'not-shared',
    params: GitIntegrateRef,
    handler: async (params, { runtime }) =>
      runtime.rebaseRuntimeGitOntoRef(params.worktree, params.ref)
  }),
  defineGitUserActMethod({
    name: 'git.branchDelete',
    permission: 'workspace',
    share: 'not-shared',
    params: GitBranchDelete,
    handler: async (params, { runtime }) =>
      runtime.deleteRuntimeGitBranch(params.worktree, params.name, params.force)
  }),
  defineGitUserActMethod({
    name: 'git.branchRename',
    permission: 'workspace',
    share: 'not-shared',
    params: GitBranchRename,
    handler: async (params, { runtime }) =>
      runtime.renameRuntimeGitBranch(params.worktree, params.name, params.newName)
  })
]
