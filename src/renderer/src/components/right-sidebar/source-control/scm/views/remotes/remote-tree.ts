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
