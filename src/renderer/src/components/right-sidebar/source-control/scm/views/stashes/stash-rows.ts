import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import type { GitStashEntry } from '../../../../../../../../shared/git/stash/git-stash'
import { gitDateMs } from '../scm-view-git-date'

/** The stash message without Git's "On main: " / "WIP on main: " prefix; the row shows the branch apart. */
export function stashSubject(entry: Pick<GitStashEntry, 'message' | 'selector'>): string {
  return entry.message.replace(/^(?:WIP on|On) [^:]+: /, '') || entry.selector
}

/** A stash as a history item, so its files load and open like a commit's (tracked changes against HEAD then). */
export function stashHistoryItem(entry: GitStashEntry): GitHistoryItem {
  const timestamp = gitDateMs(entry.date)
  return {
    id: entry.commit,
    parentIds: [],
    subject: stashSubject(entry),
    message: entry.message,
    displayId: entry.selector,
    ...(timestamp === null ? {} : { timestamp })
  }
}

/** The untracked files a stash saved, as a history item: a parentless commit, so they compare with the empty tree. */
export function stashUntrackedItem(
  entry: GitStashEntry,
  stash: GitHistoryItem
): GitHistoryItem | null {
  return entry.untrackedCommit ? { ...stash, id: entry.untrackedCommit } : null
}

/** Opens a stash's tracked changes, then its untracked files from their own commit, as their rows open them. */
export async function openAllStashChanges(
  entry: GitStashEntry,
  stash: GitHistoryItem,
  actions: {
    loadCommitFiles: (item: GitHistoryItem) => Promise<readonly unknown[]>
    openHistoryCommitDiff: (item: GitHistoryItem) => Promise<void>
  }
): Promise<void> {
  const untrackedItem = stashUntrackedItem(entry, stash)
  // `stash -u` with no tracked changes would open an empty tab; the compare is cached for the open.
  const tracked = untrackedItem ? await actions.loadCommitFiles(stash).catch(() => null) : null
  if (tracked?.length !== 0) {
    await actions.openHistoryCommitDiff(stash)
  }
  if (untrackedItem) {
    await actions.openHistoryCommitDiff(untrackedItem)
  }
}
