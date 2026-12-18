import { realpathAcrossWslDriveMount } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { PATH_ACCESS_DENIED_MESSAGE } from '../../ipc/filesystem/access/filesystem-auth'
import { isRawPathInsideOrEqual } from '../workspaces/folder-nested-git-target'
import type { ResolvedRuntimeFileTarget } from './file-target'
import type { RuntimeFileCommandHost } from './file-command-host'
import { isFolderNestedGitSelector } from '../../../shared/folder-workspaces/folder-nested-git'

/**
 * A nested folder repo spelled through the folder's registered path, which file authorization
 * matches as spelled; `repoRealPath` is the canonical repo root that bounds what it may reach.
 */
export type NestedRepoFileTarget = ResolvedRuntimeFileTarget & { repoRealPath: string }

export async function resolveNestedRepoFileTargetIfSelected(
  selector: string,
  host: Pick<RuntimeFileCommandHost, 'resolveNestedRepoFileTarget'>
): Promise<NestedRepoFileTarget | null> {
  return isFolderNestedGitSelector(selector) ? host.resolveNestedRepoFileTarget(selector) : null
}

/** Global authorization admits a link to a sibling repo or another allowed root; a nested repo may not. */
export async function requireRealPathInsideNestedRepo(
  path: string,
  target: NestedRepoFileTarget | null
): Promise<void> {
  if (
    target &&
    !isRawPathInsideOrEqual(target.repoRealPath, await realpathAcrossWslDriveMount(path))
  ) {
    throw new Error(PATH_ACCESS_DENIED_MESSAGE)
  }
}
