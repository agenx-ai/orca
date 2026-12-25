import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isBranchNameValid } from '../../git/branch-switch-target'
import { GIT_RESET_MODES } from '../../git/commands/git-ref-actions'
import { FullGitObjectId, GitFilePath, WorktreeSelector } from './git-params'
import { GitRemoteName } from './git-remote-params'

const GitRevision = lazyZodSchema(() =>
  z
    .string()
    .min(1, 'Missing ref')
    .refine((value) => !value.startsWith('-'), 'Ref must not start with -')
)

const GitSingleRefName = lazyZodSchema(() =>
  z.string().min(1).refine(isBranchNameValid, 'Invalid branch name')
)

export const GitUndoCommit = lazyZodSchema(() =>
  WorktreeSelector.extend({ commitId: FullGitObjectId })
)

export const GitReset = lazyZodSchema(() =>
  WorktreeSelector.extend({
    commitId: FullGitObjectId,
    mode: z.enum(GIT_RESET_MODES)
  })
)

/** Merge or rebase the current branch with a local or remote-tracking branch; never fetches. */
export const GitIntegrateRef = lazyZodSchema(() => WorktreeSelector.extend({ ref: GitRevision }))

export const GitBranchDelete = lazyZodSchema(() =>
  WorktreeSelector.extend({
    name: GitSingleRefName,
    force: z.boolean().optional()
  })
)

export const GitBranchRename = lazyZodSchema(() =>
  WorktreeSelector.extend({
    name: GitSingleRefName,
    newName: GitSingleRefName
  })
)

// One literal ref: refspec syntax (`*`, `:`, `^`) would push more or other refs.
const GitLiteralRef = lazyZodSchema(() =>
  z.object({ kind: z.enum(['branch', 'tag']), name: GitSingleRefName })
)

export const GitPushRef = lazyZodSchema(() =>
  WorktreeSelector.extend({
    remote: GitRemoteName,
    ref: GitLiteralRef,
    setUpstream: z.boolean().optional()
  })
)

export const GitRemoteRefDelete = lazyZodSchema(() =>
  WorktreeSelector.extend({
    remote: GitRemoteName,
    ref: GitLiteralRef
  })
)

/**
 * Fetches `<remote>`'s branch `remoteBranch`; with `branch`, also fast-forwards that existing local
 * branch to it. `remoteBranch` is the short name on the remote, without the remote prefix.
 */
export const GitBranchFastForward = lazyZodSchema(() =>
  WorktreeSelector.extend({
    remote: GitRemoteName,
    remoteBranch: GitSingleRefName,
    branch: GitSingleRefName.optional()
  })
)

/**
 * Pushes one commit to `<remote>`'s existing branch `remoteBranch` (the short name on the remote,
 * without the remote prefix); a branch with no remote-tracking ref is refused, not created.
 */
export const GitPushToCommit = lazyZodSchema(() =>
  WorktreeSelector.extend({
    remote: GitRemoteName,
    commitId: FullGitObjectId,
    remoteBranch: GitSingleRefName
  })
)

export const GitRefWorkingTreeChanges = lazyZodSchema(() =>
  WorktreeSelector.extend({
    ref: GitRevision,
    /** The user's open of the compare, which may start a stopped WSL distro; older hosts drop it. */
    wakeWslDistro: z.boolean().optional()
  })
)

/** Left side: `oldPath ?? filePath` at `commitOid`; right side: the working-tree file. */
export const GitRefWorkingTreeDiff = lazyZodSchema(() =>
  GitFilePath.extend({
    commitOid: FullGitObjectId,
    oldPath: z.string().min(1).optional(),
    /** The user's open or Retry of the diff, which may start a stopped WSL distro; older hosts drop it. */
    wakeWslDistro: z.boolean().optional()
  })
)
