import { defineMethod } from '../../../core'
import { GitListRead } from '../../../../../../shared/rpc-contract/source-control/git-params'
import { GitContributors } from '../../../../../../shared/rpc-contract/source-control/git-contributor-params'

export const GIT_REPOSITORY_VIEW_METHODS = [
  defineMethod({
    name: 'git.worktreeList',
    permission: 'workspace',
    share: 'not-shared',
    params: GitListRead,
    handler: async (params, { runtime }) =>
      runtime.listRuntimeGitWorktrees(params.worktree, params.wakeWslDistro === true)
  }),
  defineMethod({
    name: 'git.contributors',
    permission: 'workspace',
    share: 'not-shared',
    params: GitContributors,
    handler: async (params, { runtime }) =>
      runtime.listRuntimeGitContributors(
        params.worktree,
        params.scope,
        params.wakeWslDistro === true
      )
  })
]
