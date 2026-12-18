import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isSafeGitRemoteName, isSafeGitRemoteUrl } from '../../git/remotes/git-remote-entry'
import { WorktreeSelector } from './git-params'

export const GitRemoteName = lazyZodSchema(() =>
  z.string().min(1).max(255).refine(isSafeGitRemoteName, 'Invalid remote name')
)

export const GitRemoteAdd = lazyZodSchema(() =>
  WorktreeSelector.extend({
    name: GitRemoteName,
    url: z.string().min(1).max(4096).refine(isSafeGitRemoteUrl, 'Invalid remote URL')
  })
)

export const GitRemoteNameParams = lazyZodSchema(() =>
  WorktreeSelector.extend({
    name: GitRemoteName
  })
)
