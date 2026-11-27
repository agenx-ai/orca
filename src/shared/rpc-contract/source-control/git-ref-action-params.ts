import { z } from 'zod'
import { isBranchNameValid } from '../../git/branch-switch-target'
import { GIT_RESET_MODES } from '../../git/commands/git-ref-actions'
import { FullGitObjectId, WorktreeSelector } from './git-params'
import { GitRemoteName } from './git-remote-params'

const GitRevision = z
  .string()
  .min(1, 'Missing ref')
  .refine((value) => !value.startsWith('-'), 'Ref must not start with -')

const GitSingleRefName = z.string().min(1).refine(isBranchNameValid, 'Invalid branch name')

export const GitUndoCommit = WorktreeSelector.extend({ commitId: FullGitObjectId })

export const GitReset = WorktreeSelector.extend({
  commitId: FullGitObjectId,
  mode: z.enum(GIT_RESET_MODES)
})

/** Merge or rebase the current branch with a local or remote-tracking branch; never fetches. */
export const GitIntegrateRef = WorktreeSelector.extend({ ref: GitRevision })

export const GitBranchDelete = WorktreeSelector.extend({
  name: GitSingleRefName,
  force: z.boolean().optional()
})

export const GitBranchRename = WorktreeSelector.extend({
  name: GitSingleRefName,
  newName: GitSingleRefName
})

// One literal ref: refspec syntax (`*`, `:`, `^`) would push more or other refs.
const GitLiteralRef = z.object({ kind: z.enum(['branch', 'tag']), name: GitSingleRefName })

export const GitPushRef = WorktreeSelector.extend({
  remote: GitRemoteName,
  ref: GitLiteralRef,
  setUpstream: z.boolean().optional()
})

export const GitRemoteRefDelete = WorktreeSelector.extend({
  remote: GitRemoteName,
  ref: GitLiteralRef
})
