import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import { splitRemoteBranchName } from '../../../../../../../../shared/git/remotes/git-remote-branch-name'

export function dedupeRemoteTrackingRefs(refs: GitHistoryItemRef[]): GitHistoryItemRef[] {
  const localBranchNames = new Set(
    refs.filter((ref) => ref.category === 'branches').map((ref) => ref.name)
  )
  if (localBranchNames.size === 0) {
    return refs
  }

  const matchingRemotes = new Map<string, GitHistoryItemRef[]>()
  for (const ref of refs) {
    // A second slash makes the boundary between remote and branch name ambiguous.
    if (ref.category !== 'remote branches' || ref.name.indexOf('/') !== ref.name.lastIndexOf('/')) {
      continue
    }
    const branchName = splitRemoteBranchName(ref.name)?.branchName
    if (branchName === undefined || !localBranchNames.has(branchName)) {
      continue
    }
    const matches = matchingRemotes.get(branchName)
    if (matches) {
      matches.push(ref)
    } else {
      matchingRemotes.set(branchName, [ref])
    }
  }

  const duplicates = new Set<GitHistoryItemRef>()
  for (const matches of matchingRemotes.values()) {
    if (matches.length === 1) {
      duplicates.add(matches[0])
    }
  }
  return refs.filter((ref) => !duplicates.has(ref))
}
