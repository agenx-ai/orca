import { defineMethod } from '../../../core'
import {
  GitBranchDelete,
  GitBranchRename,
  GitIntegrateRef,
  GitReset,
  GitUndoCommit
} from '../../../../../../shared/rpc-contract/source-control/git-ref-action-params'

export const GIT_REF_ACTION_METHODS = [
  defineMethod({
    name: 'git.undoCommit',
    permission: 'workspace',
    share: 'not-shared',
    params: GitUndoCommit,
    handler: async (params, { runtime }) =>
      runtime.undoRuntimeGitCommit(params.worktree, params.commitId)
  }),
  defineMethod({
    name: 'git.reset',
    permission: 'workspace',
    share: 'not-shared',
    params: GitReset,
    handler: async (params, { runtime }) =>
      runtime.resetRuntimeGit(params.worktree, params.commitId, params.mode)
  }),
  defineMethod({
    name: 'git.merge',
    permission: 'workspace',
    share: 'not-shared',
    params: GitIntegrateRef,
    handler: async (params, { runtime }) => runtime.mergeRuntimeGitRef(params.worktree, params.ref)
  }),
  defineMethod({
    name: 'git.rebase',
    permission: 'workspace',
    share: 'not-shared',
    params: GitIntegrateRef,
    handler: async (params, { runtime }) =>
      runtime.rebaseRuntimeGitOntoRef(params.worktree, params.ref)
  }),
  defineMethod({
    name: 'git.branchDelete',
    permission: 'workspace',
    share: 'not-shared',
    params: GitBranchDelete,
    handler: async (params, { runtime }) =>
      runtime.deleteRuntimeGitBranch(params.worktree, params.name, params.force)
  }),
  defineMethod({
    name: 'git.branchRename',
    permission: 'workspace',
    share: 'not-shared',
    params: GitBranchRename,
    handler: async (params, { runtime }) =>
      runtime.renameRuntimeGitBranch(params.worktree, params.name, params.newName)
  })
]
