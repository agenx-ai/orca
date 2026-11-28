import { normalizeRelativePath } from '../../../../../shared/file-access/cross-platform-path'
import {
  FOLDER_ROOT_REPO_PATH,
  parseFolderNestedGitSelector
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'

// Hosts whose file RPCs reject nested repo selectors, as last probed by the editor watch.
const foldersOnlyEnvironments = new Set<string>()

export function recordRuntimeNestedFileSelectorSupport(
  environmentId: string,
  supported: boolean
): void {
  if (supported) {
    foldersOnlyEnvironments.delete(environmentId)
  } else {
    foldersOnlyEnvironments.add(environmentId)
  }
}

/**
 * The host address of a workspace file. A nested repo's file on a host without nested selectors
 * goes through its folder root, so the tab keeps its nested identity while reads still land.
 */
export function runtimeWorkspaceFileAddress(
  target: RuntimeClientTarget,
  worktreeId: string,
  relativePath: string
): { worktreeSelector: string; relativePath: string } {
  const nested = target.kind === 'environment' ? parseFolderNestedGitSelector(worktreeId) : null
  if (nested?.relativePath === FOLDER_ROOT_REPO_PATH) {
    return { worktreeSelector: toRuntimeWorktreeSelector(nested.folderSelector), relativePath }
  }
  if (
    !nested ||
    target.kind !== 'environment' ||
    !foldersOnlyEnvironments.has(target.environmentId)
  ) {
    return { worktreeSelector: toRuntimeWorktreeSelector(worktreeId), relativePath }
  }
  return {
    worktreeSelector: toRuntimeWorktreeSelector(nested.folderSelector),
    relativePath: `${normalizeRelativePath(nested.relativePath)}/${normalizeRelativePath(relativePath)}`
  }
}
