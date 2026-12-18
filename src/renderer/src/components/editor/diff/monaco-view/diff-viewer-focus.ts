import type { editor } from 'monaco-editor'
import type { DiffViewerProps } from './diff-viewer-props'

export function focusDiffEditor(
  diffEditor: editor.IStandaloneDiffEditor,
  editable: boolean | undefined,
  comparison: DiffViewerProps['fileComparisonEditing']
): void {
  if (comparison && !comparison.active) {
    return
  }
  if (editable && !comparison?.modified.readOnly) {
    diffEditor.getModifiedEditor().focus()
  } else if (comparison && !comparison.original.readOnly) {
    diffEditor.getOriginalEditor().focus()
  } else {
    diffEditor.focus()
  }
}
