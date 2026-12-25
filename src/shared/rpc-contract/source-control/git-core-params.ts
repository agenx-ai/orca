import { GIT_CHECK_IGNORE_RPC_PATH_LIMIT } from '../../git/paths/git-check-ignore-stdio'
import { isGitHistoryRef, isGitHistoryRefName } from '../../git/history/git-history-revisions'
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalGitAdmissionTier } from './git-admission-tier-params'
import { CONFLICT_RESOLUTIONS } from '../../source-control/listing/source-control-entry-actions'
import { GIT_DIFF_ENCODINGS } from '../../git/diff/git-diff-encoding'
import { GIT_SUBMODULE_ACTIONS } from '../../git/submodules/git-submodule-action'

export const WorktreeSelector = lazyZodSchema(() =>
  z.object({
    worktree: z
      .unknown()
      .transform((v) => (typeof v === 'string' ? v : ''))
      .pipe(z.string().min(1, 'Missing worktree selector'))
  })
)

export const GitStatusParams = lazyZodSchema(() =>
  WorktreeSelector.extend({
    admissionTier: OptionalGitAdmissionTier,
    includeIgnored: z.boolean().optional(),
    includeLineStats: z.boolean().optional(),
    includeUpstreamStatus: z.boolean().optional(),
    bypassEffectiveUpstreamNegativeCache: z.boolean().optional(),
    reuseLineStats: z.boolean().optional(),
    // Shape is re-validated host-side before it reaches a git argv.
    branchLineTotalMergeBase: z.string().optional(),
    /** A user act (switching here, Retry) that may start a stopped WSL distro (E9). */
    wakeWslDistro: z.boolean().optional()
  })
)

export const GitLocalBranches = lazyZodSchema(() =>
  WorktreeSelector.extend({ wakeWslDistro: z.boolean().optional() })
)

/** The stash, tag, remote, worktree and contributor lists; `wakeWslDistro` marks a user act. */
export const GitListRead = lazyZodSchema(() =>
  WorktreeSelector.extend({ wakeWslDistro: z.boolean().optional() })
)

export const GitCheckIgnored = lazyZodSchema(() =>
  WorktreeSelector.extend({
    paths: z.array(z.string().min(1, 'Missing path')).max(GIT_CHECK_IGNORE_RPC_PATH_LIMIT)
  })
)

export const GitSubmoduleStatus = lazyZodSchema(() =>
  WorktreeSelector.extend({
    submodulePath: z
      .unknown()
      .transform((v) => (typeof v === 'string' ? v : ''))
      .pipe(
        z
          .string()
          .min(1, 'Missing submodule path')
          // Why: never let a submodule path be parsed as a git flag (arg injection).
          .refine((value) => !value.startsWith('-'), 'Submodule path must not start with -')
      ),
    // The Source Control row selects HEAD→index versus index→worktree gitlink ranges.
    area: z.enum(['staged', 'unstaged', 'untracked']).optional()
  })
)

export const GitSubmoduleActionParams = lazyZodSchema(() =>
  WorktreeSelector.extend({
    action: z.enum(GIT_SUBMODULE_ACTIONS)
  })
)

/** Poll/cancel a task started by git.submoduleActionStart. */
export const GitSubmoduleTaskParams = lazyZodSchema(() =>
  WorktreeSelector.extend({
    taskId: z.string().min(1)
  })
)

export const GitFilePath = lazyZodSchema(() =>
  WorktreeSelector.extend({
    filePath: z
      .unknown()
      .transform((v) => (typeof v === 'string' ? v : ''))
      .pipe(z.string().min(1, 'Missing file path'))
  })
)

/** The path's whole new index content, as computed by the client from the selected ranges. */
export const GitStageContent = lazyZodSchema(() =>
  GitFilePath.extend({
    content: z.string()
  })
)

export const GitResolveConflict = lazyZodSchema(() =>
  GitFilePath.extend({
    resolution: z.enum(CONFLICT_RESOLUTIONS)
  })
)

const GitDiffEncoding = lazyZodSchema(() =>
  z.object({
    fileEncoding: z.enum(GIT_DIFF_ENCODINGS).optional(),
    guessFileEncoding: z.boolean().optional()
  })
)

export const GitDiff = lazyZodSchema(() =>
  GitFilePath.extend({
    staged: z.boolean(),
    compareAgainstHead: z.boolean().optional(),
    encoding: GitDiffEncoding.optional(),
    oldPath: z.string().optional(),
    wakeWslDistro: z.boolean().optional()
  })
)

// Hosts that predate knownHeadOid ignore it and resend the full blame.
export const GitBlame = lazyZodSchema(() =>
  GitFilePath.extend({
    knownHeadOid: z.string().optional(),
    includeWorkingTree: z.boolean().optional(),
    /** Blame `filePath` (repo-relative there) as committed at this commit instead of HEAD. */
    revision: FullGitObjectId.optional()
  })
)

export const GitBranchCompare = lazyZodSchema(() =>
  WorktreeSelector.extend({
    admissionTier: OptionalGitAdmissionTier,
    baseRef: z
      .unknown()
      .transform((v) => (typeof v === 'string' ? v : ''))
      .pipe(
        z
          .string()
          .min(1, 'Missing base ref')
          .refine((value) => !value.startsWith('-'), 'Base ref must not start with -')
      ),
    /** Compare this ref instead of the current HEAD; omitted keeps the existing HEAD behavior. */
    headRef: z
      .string()
      .min(1, 'Missing head ref')
      .refine((value) => !value.startsWith('-'), 'Head ref must not start with -')
      .optional()
  })
)

export const FullGitObjectId = lazyZodSchema(() =>
  z.string().regex(/^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/, 'Expected a full git object id')
)

export const GitCommitCompare = lazyZodSchema(() =>
  WorktreeSelector.extend({
    commitId: z
      .unknown()
      .transform((v) => (typeof v === 'string' ? v : ''))
      .pipe(FullGitObjectId),
    wakeWslDistro: z.boolean().optional()
  })
)

export const GitSequencer = lazyZodSchema(() =>
  WorktreeSelector.extend({
    operation: z.enum(['cherry-pick', 'revert']),
    // Abort refuses unless the paused run is still the one Source Control showed.
    expectedRunIdentity: z.string().min(1).optional()
  })
)

export const GitAbortOperation = lazyZodSchema(() =>
  WorktreeSelector.extend({
    // Abort refuses unless the paused run is still the one Source Control showed.
    expectedRunIdentity: z.string().min(1).optional()
  })
)

export const GitCreateBranch = lazyZodSchema(() =>
  WorktreeSelector.extend({
    name: z.string().min(1),
    startPoint: FullGitObjectId
  })
)

export const GitCommitAction = lazyZodSchema(() =>
  WorktreeSelector.extend({ commitId: FullGitObjectId })
)

export const GitHistoryRefName = lazyZodSchema(() =>
  z.string().refine(isGitHistoryRefName, 'Expected full branch or tag ref names')
)
// Older hosts reject commit ids; clients gate on GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY.
const GitHistoryRef = lazyZodSchema(() =>
  z.string().refine(isGitHistoryRef, 'Expected full branch or tag ref names or commit ids')
)

export const GitRefs = lazyZodSchema(() =>
  WorktreeSelector.extend({ query: z.string().max(1000).optional() })
)

export const GitHistory = lazyZodSchema(() =>
  WorktreeSelector.extend({
    limit: z.number().int().min(1).max(200).optional(),
    baseRef: z.string().nullable().optional(),
    branchOnly: z.boolean().optional(),
    branchListOnly: z.boolean().optional(),
    // Older hosts strip it and ignore ancestry-path filtering; clients gate on GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY.
    ancestryPath: z.boolean().optional(),
    refs: z
      .union([z.literal('head'), z.literal('all'), z.array(GitHistoryRef).max(1000)])
      .optional(),
    historyToken: z.string().max(100).optional(),
    skip: z.number().int().min(0).optional(),
    wakeWslDistro: z.boolean().optional(),
    // Older hosts strip these and return unfiltered history; clients gate on GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY.
    path: z.string().min(1).max(4096).optional(),
    follow: z.boolean().optional(),
    author: z.string().min(1).max(512).optional(),
    // Older hosts strip it and match `author` as a substring; clients gate on GIT_HISTORY_AUTHOR_EXACT_RUNTIME_CAPABILITY.
    authorExact: z.boolean().optional()
  })
)

export const GitBranchDiff = lazyZodSchema(() =>
  GitFilePath.extend({
    compare: z.object({
      baseRef: z.string().optional(),
      baseOid: FullGitObjectId.optional(),
      headOid: FullGitObjectId,
      mergeBase: FullGitObjectId
    }),
    encoding: GitDiffEncoding.optional(),
    oldPath: z.string().optional(),
    wakeWslDistro: z.boolean().optional()
  })
)

export const GitCommitDiff = lazyZodSchema(() =>
  GitFilePath.extend({
    commitOid: FullGitObjectId,
    parentOid: FullGitObjectId.nullable().optional(),
    encoding: GitDiffEncoding.optional(),
    oldPath: z.string().optional(),
    wakeWslDistro: z.boolean().optional()
  })
)

export const GitCommitLineDiff = lazyZodSchema(() =>
  WorktreeSelector.extend({
    oid: FullGitObjectId,
    path: z.string().min(1),
    originalLine: z.number().int().positive()
  })
)

export const GitCommit = lazyZodSchema(() =>
  WorktreeSelector.extend({
    message: z
      .unknown()
      .transform((v) => (typeof v === 'string' ? v : ''))
      .pipe(z.string().min(1, 'Missing commit message')),
    amend: z.boolean().optional()
  })
)
