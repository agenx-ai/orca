import type {
  GitHistoryItem,
  GitHistoryItemRef
} from '../../../../../../../../shared/git/history/git-history-types'
import type { GitRemoteEntry } from '../../../../../../../../shared/git/remotes/git-remote-entry'

export type RemoteBranch = { ref: GitHistoryItemRef; shortName: string }
export type RemoteBranchGroup = { remote: GitRemoteEntry; branches: RemoteBranch[] }

/**
 * Remote-tracking branches under their remote, in the remotes' order. A ref belongs to the longest
 * remote name it starts with (`origin/x` vs `origin/x/main`); refs of no listed remote are dropped.
 */
export function groupRemoteBranches(
  remotes: readonly GitRemoteEntry[],
  refs: readonly GitHistoryItemRef[]
): RemoteBranchGroup[] {
  const groups = remotes.map((remote): RemoteBranchGroup => ({ remote, branches: [] }))
  const byLength = [...groups].sort((a, b) => b.remote.name.length - a.remote.name.length)
  for (const ref of refs) {
    const group = byLength.find((entry) => ref.name.startsWith(`${entry.remote.name}/`))
    if (group) {
      group.branches.push({ ref, shortName: ref.name.slice(group.remote.name.length + 1) })
    }
  }
  return groups
}

/** Tip commit time of each branch whose tip is among `items`, keyed by ref id. */
export function remoteBranchTipTimes(
  branches: readonly RemoteBranch[],
  items: readonly GitHistoryItem[]
): Map<string, number> {
  const times = new Map<string, number>()
  const byId = new Map(items.map((item) => [item.id, item.timestamp]))
  for (const { ref } of branches) {
    const time = ref.revision ? byId.get(ref.revision) : undefined
    if (time !== undefined) {
      times.set(ref.id, time)
    }
  }
  return times
}

/** The part of `value` a refspec side's single `*` stands for ('' for an exact match); null if it does not match. */
function refspecCapture(pattern: string, value: string): string | null {
  const star = pattern.indexOf('*')
  if (star === -1) {
    return pattern === value ? '' : null
  }
  const prefix = pattern.slice(0, star)
  const suffix = pattern.slice(star + 1)
  return value.length >= prefix.length + suffix.length &&
    value.startsWith(prefix) &&
    value.endsWith(suffix)
    ? value.slice(prefix.length, value.length - suffix.length)
    : null
}

/**
 * The branch on the remote that `trackingRef` (`refs/remotes/...`) is fetched from, reversing the
 * remote's fetch refspecs; null unless exactly one `refs/heads/*` source maps to it (refspecs from
 * an older host are unknown).
 */
export function remoteTrackingSourceBranch(
  trackingRef: string,
  refspecs: readonly string[] | undefined
): string | null {
  if (!refspecs) {
    return null
  }
  const sources = new Set<string>()
  const excluded: string[] = []
  for (const refspec of refspecs) {
    const spec = refspec.startsWith('+') ? refspec.slice(1) : refspec
    if (spec.startsWith('^')) {
      excluded.push(spec.slice(1))
      continue
    }
    const colon = spec.indexOf(':')
    if (colon === -1) {
      continue
    }
    const src = spec.slice(0, colon)
    const dst = spec.slice(colon + 1)
    if (src.includes('*') !== dst.includes('*')) {
      continue
    }
    const capture = refspecCapture(dst, trackingRef)
    if (capture !== null) {
      sources.add(src.replace('*', capture))
    }
  }
  const kept = [...sources].filter((source) =>
    excluded.every((pattern) => refspecCapture(pattern, source) === null)
  )
  const prefix = 'refs/heads/'
  return kept.length === 1 && kept[0].startsWith(prefix) && kept[0].length > prefix.length
    ? kept[0].slice(prefix.length)
    : null
}
