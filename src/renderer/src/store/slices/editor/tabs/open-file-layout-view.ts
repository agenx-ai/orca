// Encode and decode live editor views so other windows can rebuild tabs with no saved file record.

import type {
  EditorTabView,
  FileComparisonTransfer
} from '../../../../../../shared/editor/views/editor-tab-view-types'
import type { PublishedTab } from '../../../../../../shared/workspace-layout/published-layout/workspace-layout-published'
import type { LayoutEditorView } from '../../../../../../shared/workspace-layout/editor-tabs/layout-editor-view'
import { pickStoredFields } from '../../../../../../shared/workspace-layout/persistence/stored-record-fields'
import { retainedComparisonText } from '@/components/editor/loading/retained-comparison-reads'
import type { OpenFile } from '../types/open-file'

const DIFF_VIEW_FIELDS = [
  'diffSource',
  'branchCompare',
  'commitCompare',
  'branchOldPath',
  'combinedAlternate',
  'combinedAreaFilter',
  'branchEntriesSnapshot',
  'commitEntriesSnapshot',
  'refWorktreeCompare',
  'refWorktreeEntriesSnapshot',
  'uncommittedEntriesSnapshot',
  'skippedConflicts'
] as const satisfies readonly (keyof OpenFile)[]

function editorTabViewOf(file: OpenFile): EditorTabView {
  switch (file.mode) {
    case 'edit': {
      const { gitRevision } = file
      return {
        mode: 'edit',
        ...pickStoredFields(file, ['conflict']),
        ...(gitRevision
          ? {
              gitRevision: {
                oid: gitRevision.oid,
                path: gitRevision.path,
                git: {
                  target: gitRevision.git.target,
                  worktreeId: gitRevision.git.worktreeId,
                  worktreePath: gitRevision.git.worktreePath,
                  ...pickStoredFields(gitRevision.git, ['connectionId'])
                }
              }
            }
          : {})
      }
    }
    case 'diff':
      return {
        mode: 'diff',
        ...(file.fileComparison
          ? { fileComparison: file.fileComparison }
          : pickStoredFields(file, DIFF_VIEW_FIELDS))
      }
    case 'markdown-preview':
      return {
        mode: 'markdown-preview',
        ...pickStoredFields(file, ['markdownPreviewSourceFileId', 'markdownPreviewAnchor'])
      }
    case 'conflict-review':
      return { mode: 'conflict-review', ...pickStoredFields(file, ['conflictReview']) }
    case 'git-graph':
      return { mode: 'git-graph' }
    case 'pull-request':
      return { mode: 'pull-request' }
    case 'check-details':
      return { mode: 'check-details', ...pickStoredFields(file, ['checkRunDetails']) }
  }
}

/** Null for a plain edit-mode file: its saved file record already rebuilds it. */
export function layoutEditorViewOfOpenFile(
  file: OpenFile,
  placementWorkspaceId = file.worktreeId
): LayoutEditorView | null {
  if (
    file.mode === 'edit' &&
    !file.conflict &&
    !file.gitRevision &&
    placementWorkspaceId === file.worktreeId
  ) {
    return null
  }
  return {
    view: editorTabViewOf(file),
    file: {
      worktreeId: file.worktreeId,
      filePath: file.filePath,
      relativePath: file.relativePath,
      language: file.language,
      ...pickStoredFields(file, [
        'runtimeEnvironmentId',
        'externalSshTargetId',
        'readOnly',
        'sourceControlOwnerHostId'
      ])
    }
  }
}

/** Snapshot live working buffers, including edits not shared with an ordinary editor tab. */
export function fileComparisonTransferOf(
  parent: OpenFile,
  files: readonly OpenFile[],
  drafts: Readonly<Record<string, string>>
): FileComparisonTransfer | undefined {
  const comparison = parent.fileComparison
  if (!comparison) {
    return undefined
  }
  const sideOf = (side: 'left' | 'right'): FileComparisonTransfer[typeof side] => {
    const file = files.find(
      (entry) =>
        entry.comparisonView?.comparisonId === parent.id && entry.comparisonView.side === side
    )
    if (!file) {
      return comparison[side]
    }
    const { filePath, relativePath, language, worktreeId, lastKnownDiskSignature } = file
    const lostText = file.comparisonView?.sourceLost
      ? retainedComparisonText(comparison[side], file)
      : undefined
    return {
      ...comparison[side],
      filePath,
      relativePath,
      language,
      worktreeId,
      operationProvenance: file.operationProvenance ?? comparison[side].operationProvenance,
      ...(lastKnownDiskSignature !== undefined ? { lastKnownDiskSignature } : {}),
      ...(file.isDirty && drafts[file.id] !== undefined ? { draft: drafts[file.id] } : {}),
      ...(file.comparisonView?.sourceLost
        ? { sourceLost: file.comparisonSourceLost ?? file.id }
        : {}),
      ...(lostText !== undefined ? { lostText } : {}),
      ...(file.comparisonHandoffBase ? { handoffBase: file.comparisonHandoffBase } : {})
    }
  }
  return { left: sideOf('left'), right: sideOf('right') }
}

/** The open file a tab showing `editorView` draws; clean, with none of a window's live state. */
export function openFileOfLayoutEditorView(
  editorView: LayoutEditorView,
  tab: Pick<PublishedTab, 'entityId' | 'isPreview' | 'fileComparisonTransfer'> & {
    worktreeId: string
  }
): OpenFile {
  const transfer = tab.fileComparisonTransfer?.sides
  const comparison = transfer && {
    left: comparisonSourceOf(transfer.left),
    right: comparisonSourceOf(transfer.right)
  }
  return {
    id: tab.entityId,
    worktreeId: tab.worktreeId,
    ...editorView.file,
    isDirty: false,
    ...(tab.isPreview ? { isPreview: true } : {}),
    ...editorView.view,
    ...(comparison && {
      fileComparison: comparison,
      filePath: comparison.right.filePath,
      relativePath: comparison.right.relativePath,
      language: comparison.right.language
    })
  }
}

export function comparisonSourceOf({
  draft: _draft,
  lastKnownDiskSignature: _signature,
  sourceLost: _lost,
  lostText: _lostText,
  handoffBase: _handoffBase,
  ...source
}: FileComparisonTransfer['left']): NonNullable<OpenFile['fileComparison']>['left'] {
  return source
}
