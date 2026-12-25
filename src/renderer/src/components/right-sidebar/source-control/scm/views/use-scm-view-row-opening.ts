import type { GitBranchCompareSummary } from '../../../../../../../shared/git/diff/git-diff-compare-types'
import { useSourceControlRowOpening } from '../../listing/use-row-opening'
import type { FlatEntry } from '../../listing/use-selection'
import { isSourceControlSplitOpenModifier } from '../../listing/split-open'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import type { ScmRepo } from '../repos/scm-repo-types'

const NO_ENTRIES: ReadonlyMap<string, FlatEntry> = new Map()
const NO_BRANCH_PATHS: ReadonlySet<string> = new Set()

/**
 * Source Control row opening for a views-pane row: the platform primary, Shift or Alt opens in a
 * split (views do not multi-select), and `branchSummary` backs openCommittedDiff. Must render inside
 * the repo's ScmViewRepoScope.
 */
export function useScmViewRowOpening(
  repo: ScmRepo,
  branchSummary: GitBranchCompareSummary | null = null
): ReturnType<typeof useSourceControlRowOpening> {
  const isMac = getShortcutPlatform() === 'darwin'
  return useSourceControlRowOpening({
    splitOpenModifier: (event) => isSourceControlSplitOpenModifier(event, isMac),
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    flatEntriesByKey: NO_ENTRIES,
    visibleBranchPaths: NO_BRANCH_PATHS,
    branchSummary
  })
}
