import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isSafeGitTagName } from '../../git/tags/git-tag'
import { FullGitObjectId, WorktreeSelector } from './git-params'

const GitTagName = lazyZodSchema(() =>
  z.string().min(1).max(255).refine(isSafeGitTagName, 'Tag name must not start with -')
)

export const GitTagCreate = lazyZodSchema(() =>
  WorktreeSelector.extend({
    name: GitTagName,
    message: z.string().max(5000).optional(),
    // Older hosts strip this and tag HEAD; clients gate it on GIT_REF_ACTIONS_RUNTIME_CAPABILITY.
    target: FullGitObjectId.optional()
  })
)

export const GitTagDelete = lazyZodSchema(() =>
  WorktreeSelector.extend({
    name: GitTagName
  })
)
