import { defineMethod } from '../../../core'
import {
  GitAbortOperation,
  GitContinueRebase,
  WorktreeSelector
} from '../../../../../../shared/rpc-contract/source-control/git-params'
import { defineGitUserActMethod } from './git-user-act-method'

export const GIT_RECOVERY_METHODS = [
  defineMethod({
    name: 'git.mutationInFlight',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeSelector,
    handler: async (params, { runtime }) => runtime.getRuntimeGitMutationInFlight(params.worktree)
  }),
  defineGitUserActMethod({
    name: 'git.abortMerge',
    permission: 'workspace',
    share: 'not-shared',
    params: GitAbortOperation,
    handler: async (params, { runtime }) =>
      runtime.abortRuntimeGitMerge(params.worktree, {
        expectedRunIdentity: params.expectedRunIdentity
      })
  }),
  defineGitUserActMethod({
    name: 'git.completeMerge',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeSelector,
    handler: async (params, { runtime }) => runtime.completeRuntimeGitMerge(params.worktree)
  }),
  defineGitUserActMethod({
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
    handler: async (params, { runtime }) => {
      const run = () =>
        runtime.continueRuntimeGitRebase(params.worktree, params.action, {
          expected: params.expected
        })
      // An effect sends `inspect` unasked, so it stays passive; Continue and Skip are user acts.
      return params.action === 'inspect'
        ? run()
        : runtime.runRuntimeGitUserAct(params.worktree, run)
    }
  }),
  defineMethod({
    name: 'git.rebaseAutoStash',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeSelector,
    handler: async (params, { runtime }) => runtime.readRuntimeGitRebaseAutoStash(params.worktree)
  })
]
