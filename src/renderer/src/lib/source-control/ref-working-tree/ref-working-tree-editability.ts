import type { GitDiffResult } from '../../../../../shared/git/diff/git-diff-compare-types'

/** A loaded diff; ref ↔ working tree reads also say whether their working-tree side is editable. */
export type RefWorkingTreeDiffReadResult = GitDiffResult & { workingTreeEditable?: boolean }

/**
 * Whether a ref ↔ working tree diff may edit and save its right side: only when the host read an
 * existing regular text file there. Missing paths, links, gitlinks and failed reads stay read-only.
 */
export function isRefWorkingTreeDiffEditable(
  diff: RefWorkingTreeDiffReadResult | null | undefined
): boolean {
  return diff?.workingTreeEditable === true
}
