import { GIT_REVERT_CONFLICT_CLIENT_CAPABILITY } from '../../../../../../shared/git/commands/git-commit-action'
import type { GitConflictOperation } from '../../../../../../shared/git/status/git-status-types'
import { isAbsolute, resolve } from 'node:path'
import {
  FOLDER_ROOT_REPO_PATH,
  parseFolderNestedGitSelector
} from '../../../../../../shared/folder-workspaces/folder-nested-git'
import { parseLinkedWorktreeGitSelector } from '../../../../../../shared/git/worktrees/git-linked-worktree-selector'
import {
  GitStatusParams,
  GitSubmoduleStatus,
  GitUpstreamStatusParams,
  WorktreeSelector
} from '../../../../../../shared/rpc-contract/source-control/git-params'
import { realpathAcrossWslDriveMount } from '../../../../../wsl/filesystem/wsl-unc-drive-fs-path'
import { folderGitPathSegments } from '../../../../../project-groups/folder-git-settings'
import { FolderGitSettingsScopes } from '../../../../../project-groups/folder-git-settings-scopes'
import {
  requireLocalRuntimeFileRoute,
  type ResolvedRuntimeFileTarget
} from '../../../../files/file-target'
import { defineMethod } from '../../../core'
import { GIT_TASK_FOLDER_METHODS } from './git-task-folder-methods'

async function nestedIgnoreSubmodules(
  runtime: { resolveRuntimeFileTarget: (selector: string) => Promise<ResolvedRuntimeFileTarget> },
  worktreeSelector: string,
  signal?: AbortSignal
): Promise<'all' | 'dirty' | 'untracked' | undefined> {
  const linked = parseLinkedWorktreeGitSelector(worktreeSelector)
  const parsed = parseFolderNestedGitSelector(linked?.parentSelector ?? worktreeSelector)
  if (!parsed || isAbsolute(parsed.relativePath)) {
    return undefined
  }
  const segments =
    parsed.relativePath === FOLDER_ROOT_REPO_PATH
      ? []
      : parsed.relativePath.split(process.platform === 'win32' ? /[\\/]/ : '/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return undefined
  }
  try {
    const folder = await runtime.resolveRuntimeFileTarget(parsed.folderSelector)
    requireLocalRuntimeFileRoute(folder)
    const rootPath = await realpathAcrossWslDriveMount(folder.worktree.path)
    const scopes = new FolderGitSettingsScopes(rootPath, signal)
    if (linked) {
      const path = linked.worktreePath
      const canonical =
        isAbsolute(path) && folderGitPathSegments(rootPath, path)
          ? await realpathAcrossWslDriveMount(path).catch(() => null)
          : null
      const inside = canonical ? folderGitPathSegments(rootPath, canonical) : null
      return (await scopes.get(inside ?? [])).settings.ignoreSubmodules ?? undefined
    }
    const canonical = segments.length
      ? await realpathAcrossWslDriveMount(resolve(rootPath, ...segments))
      : rootPath
    const inside = folderGitPathSegments(rootPath, canonical)
    return inside ? ((await scopes.get(inside)).settings.ignoreSubmodules ?? undefined) : undefined
  } catch {
    return undefined
  }
}

function projectConflictOperation(
  operation: GitConflictOperation,
  capabilities?: readonly string[]
): GitConflictOperation {
  return operation === 'revert' && !capabilities?.includes(GIT_REVERT_CONFLICT_CLIENT_CAPABILITY)
    ? 'unknown'
    : operation
}

export const GIT_STATUS_METHODS = [
  defineMethod({
    name: 'git.submoduleStatus',
    permission: 'workspace',
    share: 'not-shared',
    params: GitSubmoduleStatus,
    handler: async (params, { runtime, signal, clientCapabilities }) => {
      const ignoreSubmodules = await nestedIgnoreSubmodules(runtime, params.worktree, signal)
      const status = await runtime.getRuntimeGitSubmoduleStatus(
        params.worktree,
        params.submodulePath,
        params.area,
        ignoreSubmodules === undefined ? undefined : { ignoreSubmodules }
      )
      return {
        ...status,
        conflictOperation: projectConflictOperation(status.conflictOperation, clientCapabilities)
      }
    }
  }),
  defineMethod({
    name: 'git.status',
    permission: 'workspace',
    share: 'not-shared',
    params: GitStatusParams,
    handler: async (params, { runtime, signal, clientCapabilities }) => {
      const ignoreSubmodules = await nestedIgnoreSubmodules(runtime, params.worktree, signal)
      const options =
        ignoreSubmodules === undefined &&
        params.includeIgnored === undefined &&
        params.includeLineStats === undefined &&
        params.includeUpstreamStatus === undefined &&
        params.bypassEffectiveUpstreamNegativeCache === undefined &&
        params.reuseLineStats === undefined &&
        params.branchLineTotalMergeBase === undefined &&
        params.admissionTier === undefined &&
        params.wakeWslDistro !== true &&
        signal === undefined
          ? undefined
          : {
              ...(params.includeIgnored === undefined
                ? {}
                : { includeIgnored: params.includeIgnored }),
              ...(params.includeLineStats === undefined
                ? {}
                : { includeLineStats: params.includeLineStats }),
              ...(params.includeUpstreamStatus === undefined
                ? {}
                : { includeUpstreamStatus: params.includeUpstreamStatus }),
              ...(params.bypassEffectiveUpstreamNegativeCache === true
                ? { bypassEffectiveUpstreamNegativeCache: true }
                : {}),
              ...(params.reuseLineStats === true ? { reuseLineStats: true } : {}),
              ...(params.branchLineTotalMergeBase === undefined
                ? {}
                : { branchLineTotalMergeBase: params.branchLineTotalMergeBase }),
              ...(ignoreSubmodules === undefined ? {} : { ignoreSubmodules }),
              admissionTier: params.admissionTier ?? 'status',
              ...(params.wakeWslDistro === true ? { wakeWslDistro: true } : {}),
              ...(signal ? { signal } : {})
            }
      const status = await (options === undefined
        ? runtime.getRuntimeGitStatus(params.worktree, { admissionTier: 'status' })
        : runtime.getRuntimeGitStatus(params.worktree, options))
      return {
        ...status,
        conflictOperation: projectConflictOperation(status.conflictOperation, clientCapabilities)
      }
    }
  }),
  defineMethod({
    name: 'git.atRiskLocalFiles',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeSelector,
    handler: async (params, { runtime, signal }) =>
      runtime.readRuntimeWorktreeAtRiskLocalFiles(params.worktree, signal)
  }),
  defineMethod({
    name: 'git.conflictOperation',
    permission: 'workspace',
    share: 'not-shared',
    params: WorktreeSelector,
    handler: async (params, { runtime, clientCapabilities }) =>
      projectConflictOperation(
        await runtime.getRuntimeGitConflictOperation(params.worktree),
        clientCapabilities
      )
  }),
  defineMethod({
    name: 'git.upstreamStatus',
    permission: 'workspace',
    share: 'not-shared',
    params: GitUpstreamStatusParams,
    handler: async (params, { runtime }) =>
      runtime.getRuntimeGitUpstreamStatus(
        params.worktree,
        params.pushTarget,
        params.divergedProbeMode ? { divergedProbeMode: params.divergedProbeMode } : undefined
      )
  }),
  ...GIT_TASK_FOLDER_METHODS
]
