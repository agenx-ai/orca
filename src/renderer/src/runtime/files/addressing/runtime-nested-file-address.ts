import { normalizeRelativePath } from '../../../../../shared/file-access/cross-platform-path'
import {
  FOLDER_ROOT_REPO_PATH,
  parseFolderNestedGitSelector
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'

/**
 * The runtime address of a workspace file. A nested repo's file goes through its folder root, since
 * runtime file writes, stats, listings and formatting accept only workspace selectors.
 */
export function runtimeFolderFileAddress(
  worktreeId: string,
  relativePath: string
): { worktreeSelector: string; relativePath: string } {
  const nested = parseFolderNestedGitSelector(worktreeId)
  if (!nested) {
    return { worktreeSelector: toRuntimeWorktreeSelector(worktreeId), relativePath }
  }
  return {
    worktreeSelector: toRuntimeWorktreeSelector(nested.folderSelector),
    relativePath:
      nested.relativePath === FOLDER_ROOT_REPO_PATH
        ? relativePath
        : `${normalizeRelativePath(nested.relativePath)}/${normalizeRelativePath(relativePath)}`
  }
}

/** The host address of a workspace file on a paired runtime; the tab keeps its nested identity. */
export function runtimeWorkspaceFileAddress(
  target: RuntimeClientTarget,
  worktreeId: string,
  relativePath: string
): { worktreeSelector: string; relativePath: string } {
  return target.kind === 'environment'
    ? runtimeFolderFileAddress(worktreeId, relativePath)
    : { worktreeSelector: toRuntimeWorktreeSelector(worktreeId), relativePath }
}
