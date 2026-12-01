import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { GIT_CONTRIBUTOR_SCOPES } from '../../git/contributors/git-contributor'
import { WorktreeSelector } from './git-params'

export const GitContributors = lazyZodSchema(() =>
  WorktreeSelector.extend({
    scope: z.enum(GIT_CONTRIBUTOR_SCOPES).optional()
  })
)
