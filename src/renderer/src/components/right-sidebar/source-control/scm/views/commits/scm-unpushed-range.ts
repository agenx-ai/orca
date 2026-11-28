import {
  GIT_HISTORY_MAX_LIMIT,
  type GitBranchUpstream,
  type GitHistoryItemRef,
  type GitHistoryOptions,
  type GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'
import type { RuntimeGitLocalBranches } from '../../../../../../../../shared/worktree/catalog/runtime-worktree-contracts'

const DEFAULT_BRANCHES = ['master', 'main', 'default', 'develop', 'development']
const RANGE_CACHE_LIMIT = 128
const ranges = new Map<string, Promise<ReadonlySet<string>>>()
export const NO_UNPUSHED_COMMITS: ReadonlySet<string> = new Set()

function upstreamRef(upstream: GitBranchUpstream): string | null {
  if (upstream.gone) {
    return null
  }
  if (upstream.remote === '.') {
    return upstream.remoteRef ?? null
  }
  const { name, remote } = upstream
  if (name.startsWith('refs/')) {
    return name
  }
  if (remote && name.startsWith(`${remote}/`)) {
    return `refs/remotes/${name}`
  }
  if (name.startsWith('heads/') || name.startsWith('remotes/')) {
    return `refs/${name}`
  }
  return `refs/remotes/${name}`
}

export function scmUnpushedBaseRef(
  branch: GitHistoryItemRef,
  local: RuntimeGitLocalBranches
): string | null {
  const upstreamOf = (name: string): GitBranchUpstream | undefined =>
    local.upstreams && Object.hasOwn(local.upstreams, name) ? local.upstreams[name] : undefined
  const upstream = branch.upstream ?? upstreamOf(branch.name)
  if (upstream) {
    return upstreamRef(upstream)
  }
  const fallback = DEFAULT_BRANCHES.find((name) => local.branches.includes(name))
  if (!fallback) {
    return null
  }
  const tracking = upstreamOf(fallback)
  return tracking ? upstreamRef(tracking) : `refs/heads/${fallback}`
}

/** Cached by immutable revisions, regardless of how many pages the view has loaded. */
export function readScmUnpushedRange(
  repoKey: string,
  base: string,
  tip: string,
  fixedRange: boolean,
  read: (opts: GitHistoryOptions) => Promise<GitHistoryResult>
): Promise<ReadonlySet<string>> {
  if (base === tip) {
    return Promise.resolve(NO_UNPUSHED_COMMITS)
  }
  const key = JSON.stringify([repoKey, base, tip])
  const previous = ranges.get(key)
  const pending: Promise<ReadonlySet<string>> =
    previous ??
    read({
      ...(fixedRange ? { refs: [tip] } : {}),
      branchOnly: true,
      baseRef: base,
      limit: GIT_HISTORY_MAX_LIMIT
    })
      .then((result) => {
        if (
          !fixedRange &&
          (result.currentRef?.revision !== tip || result.branch?.baseRef.revision !== base)
        ) {
          // The legacy request follows live HEAD; it must still be the tip we asked to classify.
          if (ranges.get(key) === pending) {
            ranges.delete(key)
          }
          return NO_UNPUSHED_COMMITS
        }
        // A truncated range certifies only the commits this read returned.
        return new Set(result.items.map(({ id }) => id))
      })
      .catch((error: unknown) => {
        if (ranges.get(key) === pending) {
          ranges.delete(key)
        }
        throw error
      })
  ranges.delete(key)
  ranges.set(key, pending)
  if (ranges.size > RANGE_CACHE_LIMIT) {
    ranges.delete(ranges.keys().next().value!)
  }
  return pending
}
