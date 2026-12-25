import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'

/** The file's uncommitted revisions, oldest first: HEAD ↔ index, then index ↔ working tree. */
export type UncommittedRevisions = {
  staged: GitStatusEntry | null
  unstaged: GitStatusEntry | null
}

/**
 * The status rows of the file at `path`: its working-tree path, or the path HEAD has it at when
 * the index renames it, as a commit diff names it.
 */
export function findUncommittedRevisions(
  entries: readonly GitStatusEntry[] | undefined,
  path: string
): UncommittedRevisions {
  const staged =
    entries?.find(
      (entry) =>
        entry.area === 'staged' &&
        (entry.path === path || (entry.status === 'renamed' && entry.oldPath === path))
    ) ?? null
  const workingPath = staged?.path ?? path
  const unstaged =
    entries?.find(
      (entry) =>
        entry.path === workingPath && (entry.area === 'unstaged' || entry.area === 'untracked')
    ) ?? null
  return { staged, unstaged }
}

/** Where HEAD has the file: the source of a staged rename, else `path`. */
export function headPathOf(staged: GitStatusEntry | null, path: string): string {
  return staged?.status === 'renamed' && staged.oldPath ? staged.oldPath : path
}
