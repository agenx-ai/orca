import { defineMethod } from '../../../core'
import {
  GitAbortOperation,
  GitContinueRebase,
  WorktreeSelector
} from '../../../../../../shared/rpc-contract/source-control/git-params'

export const GIT_RECOVERY_METHODS = [
  defineMethod({
    name: 'git.mutationInFlight',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeSelector,
    handler: async (params, { runtime }) => runtime.getRuntimeGitMutationInFlight(params.worktree)
  }),
  defineMethod({
    name: 'git.abortMerge',
    permission: 'workspace',
    share: 'not-shared',
    params: GitAbortOperation,
    handler: async (params, { runtime }) =>
      runtime.abortRuntimeGitMerge(params.worktree, {
        expectedRunIdentity: params.expectedRunIdentity
      })
  }),
  defineMethod({
    name: 'git.completeMerge',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeSelector,
    handler: async (params, { runtime }) => runtime.completeRuntimeGitMerge(params.worktree)
  }),
  defineMethod({
    name: 'git.abortRebase',
    permission: 'workspace',
    share: 'not-shared',
    params: GitAbortOperation,
    handler: async (params, { runtime }) =>
      runtime.abortRuntimeGitRebase(params.worktree, {
        expectedRunIdentity: params.expectedRunIdentity
      })
  }),
  defineMethod({
    name: 'git.continueRebase',
    permission: 'workspace',
    share: 'not-shared',
    params: GitContinueRebase,
    handler: async (params, { runtime }) =>
      runtime.continueRuntimeGitRebase(params.worktree, params.action, {
        expected: params.expected
      })
  }),
  defineMethod({
    name: 'git.rebaseAutoStash',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeSelector,
    handler: async (params, { runtime }) => runtime.readRuntimeGitRebaseAutoStash(params.worktree)
  })
]
