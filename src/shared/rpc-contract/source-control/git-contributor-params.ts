import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { GIT_CONTRIBUTOR_SCOPES } from '../../git/contributors/git-contributor'
import { GitListRead } from './git-params'

export const GitContributors = lazyZodSchema(() =>
  GitListRead.extend({
    scope: z.enum(GIT_CONTRIBUTOR_SCOPES).optional()
  })
)
