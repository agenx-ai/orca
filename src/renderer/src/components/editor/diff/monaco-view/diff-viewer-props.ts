import type { WorkspaceResource } from '@/lib/workspace/ownership/workspace-copy-owner'
import type { HunkIndexWriter } from '../hunk-staging/diff-hunk-staging'
import type { LargeDiffRenderLimit } from '../../../../../../shared/source-control/diff/large-diff-render-limit'

export type FileComparisonPaneEditing = {
  readOnly: boolean
  getContent: () => string | undefined
  onContentChange: (content: string) => void
  canSave: boolean
  onSave: (modelUri?: string) => void
}

export type DiffViewerProps = {
  modelKey: string
  /** Open-file ID that owns the models, so closing the file releases every view scope. */
  modelOwnerKey?: string
  /** Pane scope ID for pendingEditorFocusRequest matching; distinct from composite modelKey. */
  viewStateId?: string
  originalModelKey?: string
  modifiedModelKey?: string
  originalContent: string
  modifiedContent: string
  /** The modified side as loaded, whose BOM a draft keeps. */
  savedContent?: string
  /** Only working-file comparisons have a distinct original resource. */
  originalFile?: { filePath: string; relativePath: string; language: string }
  language: string
  filePath: string
  relativePath: string
  sideBySide: boolean
  allowInlineFallback?: boolean
  editable?: boolean
  /** The original side is editable only in ordinary working-file comparisons. */
  fileComparisonEditing?: {
    original: FileComparisonPaneEditing
    modified: FileComparisonPaneEditing
    active: boolean
  }
  // Hosted review dialogs may have no workspace for local comments.
  worktreeId?: string
  /** The diff's tab; its review notes belong to the copy it names. */
  noteSource?: WorkspaceResource
  onAddLineComment?: (args: {
    lineNumber: number
    startLine?: number
    body: string
  }) => Promise<boolean>
  commentableLineNumbers?: readonly number[]
  addLineCommentLabel?: string
  addLineCommentPlaceholder?: string
  onContentChange?: (content: string) => void
  onSave?: (content: string) => void
  largeDiffRenderLimit?: LargeDiffRenderLimit
  // Render-limited IPC bodies are blank placeholders, never saveable drafts.
  largeDiffSaveContentAvailable?: boolean
  /** Dispose the synthetic Monaco model pair on unmount for transient dialogs not owned by openFiles. */
  disposeModelsOnUnmount?: boolean
  /** Original side checkout filter failed: display raw blob only, disable reverting from it. */
  originalConversionFailed?: boolean
  /** Disable Monaco built-in revert controls and commands (e.g. tab lost its live status entry). */
  disableRevert?: boolean
  /** Partial staging for an uncommitted diff of this path's repo. */
  hunkStaging?: {
    mode: 'unstaged' | 'staged'
    write: HunkIndexWriter
    isRename?: boolean
    oldPath?: string
    originalMissing?: boolean
  } | null
}
