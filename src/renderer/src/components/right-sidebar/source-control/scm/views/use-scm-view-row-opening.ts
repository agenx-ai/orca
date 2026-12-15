import type { GitBranchCompareSummary } from '../../../../../../../shared/git/diff/git-diff-compare-types'
import { useSourceControlRowOpening } from '../../listing/use-row-opening'
import type { FlatEntry } from '../../listing/use-selection'
import { isSourceControlSplitOpenModifier } from '../../listing/split-open'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import type { ScmRepo } from '../repos/scm-repo-types'

const NO_ENTRIES: FlatEntry[] = []
const NO_KEYS: readonly string[] = []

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
    visibleSelectionEntries: NO_ENTRIES,
    visibleBranchRowKeys: NO_KEYS,
    branchSummary
  })
}
