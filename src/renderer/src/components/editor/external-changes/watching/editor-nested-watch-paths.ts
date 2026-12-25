import {
  folderNestedRepoPath,
  parseFolderNestedGitSelector
} from '../../../../../../shared/folder-workspaces/folder-nested-git'

/** Tabs opened from a nested repo carry its selector; they belong to the folder that holds it. */
export function editorWatchOwnerId(worktreeId: string): string {
  return parseFolderNestedGitSelector(worktreeId)?.folderSelector ?? worktreeId
}

/**
 * The path a tab's id watches. A runtime nested repo also names its folder root, watched instead
 * when the host lacks nested selectors.
 */
export function editorWatchPaths(
  worktreeId: string,
  rootPath: string,
  runtimeOwner: string | null
): { worktreePath: string; nestedFallback?: { worktreeId: string; worktreePath: string } } {
  const nested = parseFolderNestedGitSelector(worktreeId)
  if (!nested) {
    return { worktreePath: rootPath }
  }
  const worktreePath = folderNestedRepoPath(rootPath, nested.relativePath)
  return runtimeOwner
    ? {
        worktreePath,
        nestedFallback: { worktreeId: nested.folderSelector, worktreePath: rootPath }
      }
    : { worktreePath }
}
