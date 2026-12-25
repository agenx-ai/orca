import type { GitPushTarget } from '../../../shared/worktree/types'

export type GitProviderStatusOptions = {
  admissionTier?: 'interactive' | 'status' | 'background'
  includeIgnored?: boolean
  includeLineStats?: boolean
  includeUpstreamStatus?: boolean
  bypassEffectiveUpstreamNegativeCache?: boolean
  reuseLineStats?: boolean
  /** Merge-base OID to measure the branch line total against; omit to skip the work. */
  branchLineTotalMergeBase?: string
  /** Explicit publish target to measure upstreamStatus against when tracking differs or is unset. */
  pushTarget?: GitPushTarget
  /** git.ignoreSubmodules override; omit to keep Git's configured behavior. */
  ignoreSubmodules?: 'all' | 'dirty' | 'untracked'
  signal?: AbortSignal
}
