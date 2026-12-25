import { defineMethod } from '../../../core'
import { GitListRead } from '../../../../../../shared/rpc-contract/source-control/git-params'
import {
  GitStashApply,
  GitStashCreate,
  GitStashDrop,
  GitStashDropMany
} from '../../../../../../shared/rpc-contract/source-control/git-stash-params'
import { defineGitUserActMethod } from './git-user-act-method'

export const GIT_STASH_METHODS = [
  defineMethod({
    name: 'git.stashList',
    permission: 'workspace',
    share: 'not-shared',
    params: GitListRead,
    handler: async (params, { runtime }) =>
      runtime.listRuntimeGitStashes(params.worktree, params.wakeWslDistro === true)
  }),
  defineGitUserActMethod({
    name: 'git.stashCreate',
    permission: 'workspace',
    share: 'not-shared',
    params: GitStashCreate,
    handler: async (params, { runtime }) =>
      runtime.createRuntimeGitStash(params.worktree, {
        ...(params.message === undefined ? {} : { message: params.message }),
        ...(params.includeUntracked === undefined
          ? {}
          : { includeUntracked: params.includeUntracked }),
        ...(params.staged === undefined ? {} : { staged: params.staged })
      })
  }),
  defineGitUserActMethod({
    name: 'git.stashApply',
    permission: 'workspace',
    share: 'not-shared',
    params: GitStashApply,
    handler: async (params, { runtime }) =>
      runtime.applyRuntimeGitStash(
        params.worktree,
        params.index,
        params.pop === true,
        params.commit
      )
  }),
  defineGitUserActMethod({
    name: 'git.stashDrop',
    permission: 'workspace',
    share: 'not-shared',
    params: GitStashDrop,
    handler: async (params, { runtime }) =>
      runtime.dropRuntimeGitStash(params.worktree, params.index, params.commit)
  }),
  defineGitUserActMethod({
    name: 'git.stashDropMany',
    permission: 'workspace',
    share: 'not-shared',
    params: GitStashDropMany,
    handler: async (params, { runtime }) =>
      runtime.dropRuntimeGitStashes(params.worktree, params.commits)
  })
]
