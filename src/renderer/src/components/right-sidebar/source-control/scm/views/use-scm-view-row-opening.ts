import { isMacUserAgent } from '@/app-shell/platform/user-agent-platform'
import type { GitBranchCompareSummary } from '../../../../../../../shared/git/diff/git-diff-compare-types'
import { useSourceControlRowOpening } from '../../listing/use-row-opening'
import type { FlatEntry } from '../../listing/use-selection'
import type { ScmRepo } from '../repos/scm-repo-types'

const NO_ENTRIES: FlatEntry[] = []
const NO_KEYS: readonly string[] = []

/**
 * Source Control row opening for a views-pane row: Ctrl/Cmd/Shift/Alt-click opens in a split, and
 * `branchSummary` backs openCommittedDiff. Must render inside the repo's ScmViewRepoScope.
 */
export function useScmViewRowOpening(
  repo: ScmRepo,
  branchSummary: GitBranchCompareSummary | null = null
): ReturnType<typeof useSourceControlRowOpening> {
  return useSourceControlRowOpening({
    isMac: isMacUserAgent(),
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    visibleSelectionEntries: NO_ENTRIES,
    visibleBranchRowKeys: NO_KEYS,
    branchSummary
  })
}
