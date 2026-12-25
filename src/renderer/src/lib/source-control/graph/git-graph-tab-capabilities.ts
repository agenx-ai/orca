import {
  FOLDER_ROOT_REPO_PATH,
  parseFolderNestedGitSelector
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import { GIT_GRAPH_TAB_CAPABILITY } from '../../../../../shared/source-control/runtime/git-graph-capabilities'
import {
  FILES_NESTED_SELECTOR_RUNTIME_CAPABILITY,
  FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { folderIdOfSelector } from '../../../../../shared/workspace/identity/workspace-scope'

export function gitGraphCapabilities(worktreeId: string): RuntimeCapability[] {
  const nested = parseFolderNestedGitSelector(worktreeId)
  if (nested?.relativePath === FOLDER_ROOT_REPO_PATH) {
    return [GIT_GRAPH_TAB_CAPABILITY, FOLDER_ROOT_REPO_RUNTIME_CAPABILITY]
  }
  // Hosts predating nested Git selectors on “Open as Folder” roots also lack nested file selectors.
  return nested && !folderIdOfSelector(nested.folderSelector)
    ? [GIT_GRAPH_TAB_CAPABILITY, FILES_NESTED_SELECTOR_RUNTIME_CAPABILITY]
    : [GIT_GRAPH_TAB_CAPABILITY]
}
