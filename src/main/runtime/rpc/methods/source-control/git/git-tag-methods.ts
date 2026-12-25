import { defineMethod } from '../../../core'
import { GitListRead } from '../../../../../../shared/rpc-contract/source-control/git-params'
import {
  GitTagCreate,
  GitTagDelete
} from '../../../../../../shared/rpc-contract/source-control/git-tag-params'
import { defineGitUserActMethod } from './git-user-act-method'

export const GIT_TAG_METHODS = [
  defineMethod({
    name: 'git.tagList',
    permission: 'workspace',
    share: 'not-shared',
    params: GitListRead,
    handler: async (params, { runtime }) =>
      runtime.listRuntimeGitTags(params.worktree, params.wakeWslDistro === true)
  }),
  defineGitUserActMethod({
    name: 'git.tagCreate',
    permission: 'workspace',
    share: 'not-shared',
    params: GitTagCreate,
    handler: async (params, { runtime }) =>
      runtime.createRuntimeGitTag(params.worktree, params.name, params.message, params.target)
  }),
  defineGitUserActMethod({
    name: 'git.tagDelete',
    permission: 'workspace',
    share: 'not-shared',
    params: GitTagDelete,
    handler: async (params, { runtime }) =>
      runtime.deleteRuntimeGitTag(params.worktree, params.name)
  })
]
