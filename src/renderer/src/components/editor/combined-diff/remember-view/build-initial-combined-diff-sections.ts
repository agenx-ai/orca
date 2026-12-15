import type { DiffSection } from '../../diff/sections/diff-section-types'
import { getCombinedDiffFileTreeSectionKey } from '../resolve-changes/combined-diff-section-identity'
import {
  collectCountedCombinedDiffPasses,
  getCombinedDiffCountingPassKey,
  getCombinedDiffEntryLoadArea,
  shouldLoadCombinedDiffOnDemand
} from '../load-sections/combined-diff-on-demand-load'
import type { CombinedDiffEntrySet } from '../resolve-changes/use-combined-diff-entry-set'

export function buildInitialCombinedDiffSections(
  { entries, treeMode }: Pick<CombinedDiffEntrySet, 'entries' | 'treeMode'>,
  collapsed: boolean
): DiffSection[] {
  // Count evidence is per pass: compare success does not prove uncommitted rows were counted.
  const countedPasses = collectCountedCombinedDiffPasses(entries)
  return entries.map((entry) => {
    const loadOnDemand = shouldLoadCombinedDiffOnDemand({
      added: 'added' in entry ? entry.added : undefined,
      removed: 'removed' in entry ? entry.removed : undefined,
      path: entry.path,
      area: getCombinedDiffEntryLoadArea(entry),
      submodule: 'submodule' in entry ? entry.submodule : undefined,
      hasCountedSiblings: countedPasses.has(getCombinedDiffCountingPassKey(entry))
    })
    return {
      key: getCombinedDiffFileTreeSectionKey(treeMode, entry),
      path: entry.path,
      status: entry.status,
      area: 'area' in entry ? entry.area : undefined,
      oldPath: entry.oldPath,
      added: 'added' in entry ? entry.added : undefined,
      removed: 'removed' in entry ? entry.removed : undefined,
      originalContent: '',
      modifiedContent: '',
      collapsed,
      loading: !loadOnDemand,
      loadOnDemand,
      error: undefined,
      dirty: false,
      diffResult: null,
      largeDiffRenderLimit: null
    }
  })
}
