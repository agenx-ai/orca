import { defineMethod } from '../../../core'
import {
  GitRefWorkingTreeChanges,
  GitRefWorkingTreeDiff
} from '../../../../../../shared/rpc-contract/source-control/git-ref-action-params'
import { remoteDiffContentBudget } from './git-diff-methods'

export const GIT_REF_WORKING_TREE_METHODS = [
  defineMethod({
    name: 'git.refWorkingTreeChanges',
    permission: 'workspace',
    share: 'not-shared',
    params: GitRefWorkingTreeChanges,
    handler: async (params, { runtime, clientKind, requestId }) =>
      runtime.getRuntimeGitRefWorkingTreeChanges(
        params.worktree,
        params.ref,
        remoteDiffContentBudget(clientKind, requestId),
        params.wakeWslDistro === true
      )
  }),
  defineMethod({
    name: 'git.refWorkingTreeDiff',
    permission: 'workspace',
    share: 'not-shared',
    params: GitRefWorkingTreeDiff,
    handler: async (
      { worktree, commitOid, filePath, oldPath, wakeWslDistro },
      { runtime, clientKind, requestId }
    ) =>
      runtime.getRuntimeGitRefWorkingTreeDiff(
        worktree,
        { commitOid, filePath, ...(oldPath ? { oldPath } : {}) },
        remoteDiffContentBudget(clientKind, requestId),
        wakeWslDistro === true
      )
  })
]
