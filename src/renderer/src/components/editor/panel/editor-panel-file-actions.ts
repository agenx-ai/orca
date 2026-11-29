import { useAppStore } from '@/store/index'
import { editorViewPlacement } from '@/store/slices/editor/tabs/editor-view-placement'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { getEditorPanelRenderModel } from './editor-panel-render-model'
import {
  FOLDER_ROOT_REPO_PATH,
  parseFolderNestedGitSelector
} from '../../../../../shared/folder-workspaces/folder-nested-git'

/** A nested repo's diff carries the repo selector; its file belongs to the folder, as in Explorer. */
function workingFileOwner(file: OpenFile): { worktreeId: string; relativePath: string } {
  const nested = parseFolderNestedGitSelector(file.worktreeId)
  if (!nested) {
    return { worktreeId: file.worktreeId, relativePath: file.relativePath }
  }
  return {
    worktreeId: nested.folderSelector,
    relativePath:
      nested.relativePath === FOLDER_ROOT_REPO_PATH
        ? file.relativePath
        : `${nested.relativePath}/${file.relativePath}`
  }
}

export function editorPanelFileActions(
  file: OpenFile,
  viewStateId: string | null,
  model: Pick<ReturnType<typeof getEditorPanelRenderModel>, 'openFileState' | 'resolvedLanguage'>
) {
  const handleOpenDiffTargetFile = (
    preferredMarkdownViewMode?: 'rich',
    revealLine?: number
  ): void => {
    if (!model.openFileState.canOpen) {
      return
    }
    const { openFile, setEditorViewMode, setMarkdownViewMode, setPendingEditorReveal } =
      useAppStore.getState()
    const openedFileId = openFile(
      {
        filePath: file.filePath,
        ...workingFileOwner(file),
        runtimeEnvironmentId: file.runtimeEnvironmentId,
        language: detectLanguage(file.relativePath),
        mode: 'edit'
      },
      editorViewPlacement(useAppStore.getState(), file, viewStateId)
    )
    if (preferredMarkdownViewMode) {
      setEditorViewMode(openedFileId, 'edit')
      setMarkdownViewMode(openedFileId, preferredMarkdownViewMode)
    }
    // Like VS Code's Open File from a commit diff: land where the diff is scrolled.
    if (revealLine && (file.diffSource === 'commit' || file.diffSource === 'ref-worktree')) {
      setPendingEditorReveal({
        filePath: file.filePath,
        fileId: openedFileId,
        line: revealLine,
        column: 1,
        matchLength: 0
      })
    }
  }
  const handleOpenMarkdownPreview = (): void => {
    useAppStore.getState().openMarkdownPreview(
      {
        filePath: file.filePath,
        relativePath: file.relativePath,
        worktreeId: file.worktreeId,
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
