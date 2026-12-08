import type { Translate } from '@/i18n/use-translate'
import type { DiffViewerProps } from '../monaco-view/diff-viewer-props'

type LargeDiffSaveAction = { label: string; description?: string; onClick: () => void }

export function getDiffViewerLargeDiffSaveActions(
  {
    editable,
    fileComparisonEditing,
    filePath,
    originalFile,
    relativePath,
    modifiedContent,
    onSave,
    largeDiffSaveContentAvailable = true
  }: DiffViewerProps,
  t: Translate
): LargeDiffSaveAction[] {
  const save = t('auto.components.editor.DiffViewer.b5675b0694', 'Save')
  if (fileComparisonEditing) {
    return [
      {
        pane: fileComparisonEditing.original,
        label: t('editor.fileComparison.left', 'Left: {{path}}', {
          path: originalFile?.relativePath ?? filePath
        })
      },
      {
        pane: fileComparisonEditing.modified,
        label: t('editor.fileComparison.right', 'Right: {{path}}', { path: relativePath })
      }
    ]
      .filter(({ pane }) => pane.canSave)
      .map(({ pane, label }) => ({ label: `${save} — ${label}`, onClick: () => pane.onSave() }))
  }
  // IPC can prune oversized text bodies; allow fallback saves only when modified content is complete.
  if (!editable || !onSave || !largeDiffSaveContentAvailable) {
    return []
  }

  return [
    {
      label: save,
      description: t(
        'auto.components.editor.DiffViewer.593f2193f6',
        'This draft crossed the safe display limit, but it can still be saved.'
      ),
      onClick: () => onSave(modifiedContent)
    }
  ]
}
