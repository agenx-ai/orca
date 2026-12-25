import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  FOLDER_ROOT_REPO_PATH,
  parseFolderNestedGitSelector
} from '../../../../../shared/folder-workspaces/folder-nested-git'

/** A nested repo's diff carries the repo selector; its file belongs to the folder, as in Explorer. */
export function workingFileOwner(file: Pick<OpenFile, 'worktreeId' | 'relativePath'>): {
  worktreeId: string
  relativePath: string
} {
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
