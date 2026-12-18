import {
  buildSourceControlTree,
  compactSourceControlTree,
  type SourceControlTreeEntry,
  type SourceControlTreeNode
} from '../../../../../shared/source-control/listing/source-control-tree'

export type ScmViewsFilesLayout = 'auto' | 'list' | 'tree'

export const DEFAULT_SCM_VIEWS_FILES_LAYOUT: ScmViewsFilesLayout = 'auto'
export const SCM_VIEWS_FILES_AUTO_THRESHOLD = 5

export function isScmViewsFilesLayout(value: unknown): value is ScmViewsFilesLayout {
  return value === 'auto' || value === 'list' || value === 'tree'
}

export function resolveScmViewsFilesLayout(
  layout: ScmViewsFilesLayout,
  fileCount: number,
  threshold = SCM_VIEWS_FILES_AUTO_THRESHOLD
): 'list' | 'tree' {
  if (layout === 'list') {
    return 'list'
  }
  if (layout === 'tree') {
    return 'tree'
  }
  return fileCount > threshold ? 'tree' : 'list'
}

/** Builds a compacted tree (single-child directory chains merged) for commit/stash/compare files. */
export function buildCommitFilesTree<E extends SourceControlTreeEntry>(
  entries: readonly E[]
): SourceControlTreeNode<E, 'commit'>[] {
  return compactSourceControlTree(buildSourceControlTree('commit', [...entries]))
}
