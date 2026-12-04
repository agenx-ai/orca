import { defineMethod } from '../../../core'
import { WorktreeSelector } from '../../../../../../shared/rpc-contract/source-control/git-params'
import { GitContributors } from '../../../../../../shared/rpc-contract/source-control/git-contributor-params'

export const GIT_REPOSITORY_VIEW_METHODS = [
  defineMethod({
    name: 'git.worktreeList',
    permission: 'workspace',
    params: WorktreeSelector,
    handler: async (params, { runtime }) => runtime.listRuntimeGitWorktrees(params.worktree)
  }),
  defineMethod({
    name: 'git.contributors',
    permission: 'workspace',
    params: GitContributors,
    handler: async (params, { runtime }) =>
      runtime.listRuntimeGitContributors(params.worktree, params.scope)
  })
]
