import { useAppStore } from '@/store/index'
import { editorViewPlacement } from '@/store/slices/editor/tabs/editor-view-placement'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { getEditorPanelRenderModel } from './editor-panel-render-model'
import { workingFileOwner } from './editor-working-file-owner'

export function editorPanelFileActions(
  file: OpenFile,
  viewStateId: string | null,
  model: Pick<ReturnType<typeof getEditorPanelRenderModel>, 'openFileState' | 'resolvedLanguage'>
) {
  const handleOpenDiffTargetFile = (
    preferredMarkdownViewMode?: 'rich' | 'source',
    revealLine?: number
  ): void => {
    if (!model.openFileState.canOpen) {
      return
    }
    const { openFile, setEditorViewMode, setMarkdownViewMode, setPendingEditorReveal } =
      useAppStore.getState()
    const revealTargetLine =
      file.diffSource === 'commit' || file.diffSource === 'ref-worktree' ? revealLine : undefined
    const openedFileId = openFile(
      {
        filePath: file.filePath,
        ...workingFileOwner(file),
        runtimeEnvironmentId: file.runtimeEnvironmentId,
        language: detectLanguage(file.relativePath),
        mode: 'edit'
      },
      {
        ...editorViewPlacement(useAppStore.getState(), file, viewStateId),
        requireSelectionForResult: revealTargetLine !== undefined
      }
    )
    const setView = (fileId: string): void => {
      if (!preferredMarkdownViewMode) {
        return
      }
      setEditorViewMode(fileId, 'edit')
      setMarkdownViewMode(fileId, preferredMarkdownViewMode)
    }
    const setReveal = (fileId?: string): void => {
      // Like VS Code's Open File from a commit diff: land where the diff is scrolled.
      if (revealTargetLine !== undefined) {
        setPendingEditorReveal({
          filePath: file.filePath,
          fileId,
          line: revealTargetLine,
          column: 1,
          matchLength: 0
        })
      }
    }
    if (typeof openedFileId === 'string') {
      setView(openedFileId)
      setReveal(openedFileId)
      return
    }
    void openedFileId.then((id) => {
      if (!id) {
        return
      }
      setView(id)
      setReveal(id)
    })
  }
  const handleOpenMarkdownPreview = (): void => {
    useAppStore.getState().openMarkdownPreview(
      {
        filePath: file.filePath,
        ...workingFileOwner(file),
        runtimeEnvironmentId: file.runtimeEnvironmentId,
        language: model.resolvedLanguage
      },
      {
        sourceFileId: file.id,
        ...editorViewPlacement(useAppStore.getState(), file, viewStateId)
      }
    )
  }
  return { handleOpenDiffTargetFile, handleOpenMarkdownPreview }
}
