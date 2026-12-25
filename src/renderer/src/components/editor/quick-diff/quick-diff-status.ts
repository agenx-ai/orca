import type { GitBlameResult } from '../../../../../shared/git/blame/git-blame-types'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'

function inSubmodule(entry: GitStatusEntry, relativePath: string): boolean {
  return !!entry.submodule && relativePath.startsWith(`${entry.path}/`)
}

/** The rows that bear on the file's index side: the file's own, and a submodule holding it. */
function indexRows(
  entries: readonly GitStatusEntry[] | undefined,
  relativePath: string
): GitStatusEntry[] {
  return (entries ?? []).filter(
    (entry) => entry.path === relativePath || inSubmodule(entry, relativePath)
  )
}

/**
 * Like VS Code, untracked and conflicted files have no baseline. Neither does a file in a submodule
 * whose checkout moved off the parent's gitlink: the parent then diffs two submodule commits, not
 * the submodule's index.
 */
export function quickDiffStatusSkips(
  entries: readonly GitStatusEntry[] | undefined,
  relativePath: string
): boolean {
  return indexRows(entries, relativePath).some((entry) =>
    entry.path === relativePath
      ? entry.area === 'untracked' || entry.conflictStatus === 'unresolved'
      : entry.area !== 'staged' && !!entry.submodule?.commitChanged
  )
}

/** A tracked row, beside an untracked one, proves the file has an index entry. */
export function quickDiffStatusTracks(
  entries: readonly GitStatusEntry[] | undefined,
  relativePath: string
): boolean {
  return !!entries?.some((entry) => entry.path === relativePath && entry.area !== 'untracked')
}

/**
 * What a status read changes about the baseline. Unstaged counts move on every save but leave the
 * index alone, so only staged rows, conflicts, untracked and the submodule state count.
 */
export function quickDiffStatusKey(
  entries: readonly GitStatusEntry[] | undefined,
  relativePath: string
): string {
  if (!entries) {
    return ''
  }
  return JSON.stringify(
    indexRows(entries, relativePath)
      .filter(
        (entry) => entry.path !== relativePath || entry.area !== 'unstaged' || entry.conflictStatus
      )
      .map((entry) =>
        entry.path === relativePath
          ? [
              entry.area,
              entry.status,
              entry.oldPath,
              entry.conflictStatus,
              entry.indexOid,
              entry.added,
              entry.removed
            ]
          : [entry.path, entry.area, entry.submodule?.commitChanged]
      )
  )
}

/**
 * Whether the file's own repo indexes it, read from a working-tree blame: not in HEAD and nothing
 * staged means untracked; in HEAD, an empty unstaged baseline is an empty blob unless the index
 * deleted it. Undefined when the blame can't tell (older hosts, failed reads).
 */
export function quickDiffBlameIndexes(blame: GitBlameResult): boolean | undefined {
  if (blame.workingTreeState !== 'working') {
    return undefined
  }
  if (blame.kind === 'untracked') {
    return blame.indexText !== undefined
  }
  if (blame.kind === 'ready') {
    return blame.indexText !== undefined || blame.headText === ''
  }
  return undefined
}

/**
 * True while this repository's status is actively kept fresh — either by the active single-repo
 * status poller or by an open Source Control panel observing this repo in the current scope.
 * Cached `gitStatusByWorktree` entries linger after SCM closes or when status is truncated.
 */
export function isQuickDiffStatusObserved(params: {
  panelVisible: boolean
  hasStatusEntries: boolean
  statusTruncated?: boolean
  activeWorktreePolled?: boolean
  liveScopeKey: string | null
  publishedScopeKey: string | null
  repos: readonly { key: string; worktreeId: string }[]
  selectedKeys: readonly string[]
  worktreeId: string | undefined
}): boolean {
  const {
    panelVisible,
    hasStatusEntries,
    statusTruncated,
    activeWorktreePolled,
    liveScopeKey,
    publishedScopeKey,
    repos,
    selectedKeys,
    worktreeId
  } = params
  if (!hasStatusEntries || statusTruncated || !worktreeId) {
    return false
  }
  if (activeWorktreePolled) {
    return true
  }
  if (!panelVisible || liveScopeKey === null || publishedScopeKey !== liveScopeKey) {
    return false
  }
  return repos.some((repo) => selectedKeys.includes(repo.key) && repo.worktreeId === worktreeId)
}
