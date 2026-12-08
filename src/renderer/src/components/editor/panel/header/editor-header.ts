import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { GitBranchChangeEntry } from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import { getEditorDisplayLabel } from './editor-labels'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { isVirtualEditorFile } from '@/store/slices/editor/tabs/editor-tab-content-type'
import { isLinkedWorktreeGitSelector } from '../../../../../../shared/git/worktrees/git-linked-worktree-selector'

export type EditorHeaderCopyState = {
  copyText: string | null
  copyToastLabel: string
  pathLabel: string
  pathTitle: string
}

export type EditorHeaderOpenFileState = {
  canOpen: boolean
  /** A commit or ref diff opens the working-tree file, which is confirmed gone. */
  missingInWorktree?: boolean
  /** Diffs of linked worktrees outside the workspace are read-only and cannot open an edit tab. */
  externalWorktreeReadOnly?: boolean
}

/** Whether the panel shows its own path header; virtual tabs name the document themselves. */
export function shouldShowEditorPanelHeader(file: OpenFile, isCombinedDiff: boolean): boolean {
  return !file.fileComparison && !isCombinedDiff && !isVirtualEditorFile(file)
}

export function getEditorHeaderCopyState(
  file: OpenFile,
  t: Translate = translate
): EditorHeaderCopyState {
  if (file.mode === 'conflict-review') {
    return {
      copyText: file.filePath,
      copyToastLabel: t(
        'auto.components.editor.editorHeader.worktreePathCopied',
        'Worktree path copied'
      ),
      pathLabel: t('auto.components.editor.editorLabels.conflictReview', 'Conflict Review'),
      pathTitle: file.filePath
    }
  }

  if (file.mode === 'git-graph') {
    return {
      copyText: null,
      copyToastLabel: '',
      pathLabel: t('gitGraph.title', 'Git Graph'),
      pathTitle: t('gitGraph.title', 'Git Graph')
    }
  }
  if (file.mode === 'check-details') {
    const label =
      file.checkRunDetails?.check.name ??
      t('auto.components.editor.editorHeader.checkDetails', 'Check details')
    return {
      copyText: null,
      copyToastLabel: t(
        'auto.components.editor.editorHeader.checkDetailsCopied',
        'Check details copied'
      ),
      pathLabel: label,
      pathTitle: label
    }
  }

  const isCombinedDiff =
    file.mode === 'diff' &&
    (file.diffSource === 'combined-all' ||
      file.diffSource === 'combined-uncommitted' ||
      file.diffSource === 'combined-branch' ||
      file.diffSource === 'combined-commit' ||
      file.diffSource === 'combined-ref-worktree')

  if (isCombinedDiff) {
    return {
      copyText: file.filePath,
      copyToastLabel: t(
        'auto.components.editor.editorHeader.worktreePathCopied',
        'Worktree path copied'
      ),
      pathLabel: file.relativePath,
      pathTitle: file.filePath
    }
  }

  const displayLabel = getEditorDisplayLabel(file, 'fullPath', t)

  return {
    copyText: file.filePath,
    copyToastLabel: t('auto.components.editor.editorHeader.filePathCopied', 'File path copied'),
    pathLabel: displayLabel,
    pathTitle: displayLabel
  }
}

export function getEditorHeaderOpenFileState(
  file: OpenFile,
  worktreeEntry?: GitStatusEntry | null,
  branchEntry?: GitBranchChangeEntry | null,
  /** Whether the working-tree file exists; null while unknown. */
  worktreeFileExists: boolean | null = null
): EditorHeaderOpenFileState {
  const isSingleDiff =
    file.mode === 'diff' &&
    file.diffSource !== undefined &&
    file.diffSource !== 'combined-all' &&
    file.diffSource !== 'combined-uncommitted' &&
    file.diffSource !== 'combined-branch' &&
    file.diffSource !== 'combined-commit' &&
    file.diffSource !== 'combined-ref-worktree'

  if (!isSingleDiff) {
    return { canOpen: false }
  }
  if (isLinkedWorktreeGitSelector(file.worktreeId)) {
    return { canOpen: false, externalWorktreeReadOnly: true }
  }

  if (file.diffSource === 'branch') {
    return { canOpen: branchEntry?.status !== 'deleted' || !branchEntry }
  }
  // History diffs open today's working-tree file; only a confirmed absence disables it.
  if (file.diffSource === 'commit' || file.diffSource === 'ref-worktree') {
    return worktreeFileExists === false
      ? { canOpen: false, missingInWorktree: true }
      : { canOpen: true }
  }

  // Diff snapshots outlive status rows; missing live entries must not hide an otherwise valid open-file action.
  if (!worktreeEntry) {
    return { canOpen: true }
  }

  return { canOpen: worktreeEntry.status !== 'deleted' }
}
