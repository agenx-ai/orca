import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PluginHostMethodContext } from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'
import {
  pluginRuntimeFailure,
  pluginWorkspaceSelector as workspaceSelector,
  type PluginRuntimeRpc
} from './plugin-host-runtime-call'
import {
  SSH_WORKSPACE_UNAVAILABLE_MESSAGE,
  worktreeShowAnswer,
  type WorktreeShowAnswer
} from './plugin-workspace-file-environment-call'
import {
  getWatchedPairedWorkspace,
  resolvePairedWorkspaceRoute
} from './plugin-workspace-file-paired-route'
import { assertLocalWorkspacePathsInsideRoot } from './plugin-workspace-file-root-guard'

export {
  TOO_LARGE_MESSAGE,
  WORKSPACE_FILES_UPDATE_REQUIRED_MESSAGE,
  assertRemoteCapabilities,
  callCleanup,
  callEnvironment,
  callMutation,
  callRoute
} from './plugin-workspace-file-environment-call'

export type WorkspaceFileRoute =
  | {
      kind: 'local'
      hostId: typeof LOCAL_EXECUTION_HOST_ID
      rootPath: string
      /** `id:<raw worktree id>`, or the identity form: resolvable by the endpoint that serves the workspace. */
      selector: string
    }
  | {
      kind: 'runtime'
      environmentId: string
      selector: string
      /** The environment runtime the scan reached; pins later calls to it. */
      runtimeId?: string
      instanceId?: string
    }

function rawRuntimeRpc(ctx: PluginHostMethodContext): PluginRuntimeRpc {
  const call = ctx.services.runtimeRpc
  if (!call) {
    throw new PluginHostCallError('unavailable', 'this Orca host cannot run workspace actions')
  }
  return call
}

function isSelectorNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'selector_not_found'
  )
}

/**
 * The host that owns a workspace, independent of the focused workspace; absent host reads local.
 * A paired-only workspace is found by scanning the paired environments, then confirmed on its server.
 */
export async function resolveWorkspaceRoute(
  ctx: PluginHostMethodContext,
  workspaceId: string
): Promise<WorkspaceFileRoute> {
  const watched = getWatchedPairedWorkspace(workspaceId)
  if (watched) {
    return watched
  }
  const call = rawRuntimeRpc(ctx)
  let shown: WorktreeShowAnswer
  try {
    shown = worktreeShowAnswer.parse(
      await call(
        'worktree.show',
        { worktree: workspaceSelector(workspaceId), matchFolderWorkspaces: true },
        ctx.scope.signal ? { signal: ctx.scope.signal } : {}
      )
    )
  } catch (error) {
    // Why raw: only the runtime's own code proves the workspace is absent here; the mapped
    // plugin error would hide it behind `action_failed`.
    if (isSelectorNotFound(error)) {
      return resolvePairedWorkspaceRoute(ctx, workspaceId)
    }
    throw pluginRuntimeFailure(error)
  }
  const selector = `id:${shown.worktree.id}`
  const ownerEnvironmentId = shown.worktree.runtimeOwnerEnvironmentId?.trim()
  if (ownerEnvironmentId) {
    return {
      kind: 'runtime',
      environmentId: ownerEnvironmentId,
      selector,
      instanceId: shown.worktree.instanceId
    }
  }
  const hostId = shown.worktree.hostId?.trim() || LOCAL_EXECUTION_HOST_ID
  const parsed = parseExecutionHostId(hostId)
  if (!parsed) {
    throw new PluginHostCallError('unavailable', 'the workspace names no reachable host')
  }
  switch (parsed.kind) {
    case 'local':
      return {
        kind: 'local',
        hostId: parsed.id,
        rootPath: shown.worktree.path,
        // Why identity: two local hosts may hold the same bare id, which `id:` cannot disambiguate.
        selector: workspaceId.startsWith('identity:') ? workspaceId : selector
      }
    case 'runtime':
      return {
        kind: 'runtime',
        environmentId: parsed.environmentId,
        selector,
        instanceId: shown.worktree.instanceId
      }
    case 'ssh':
      // Why: the desktop has no plugin file route to an SSH target; a paired server owns it.
      throw new PluginHostCallError('unavailable', SSH_WORKSPACE_UNAVAILABLE_MESSAGE)
  }
}

/** Local only: the selected workspace root must contain every path, symlinks included. */
export async function assertLocalPaths(
  route: WorkspaceFileRoute,
  relativePaths: readonly string[]
): Promise<void> {
  if (route.kind !== 'local') {
    return
  }
  try {
    await assertLocalWorkspacePathsInsideRoot(route.rootPath, relativePaths)
  } catch (error) {
    if (error instanceof PluginHostCallError) {
      throw error
    }
    const detail = error instanceof Error ? error.message : String(error)
    if (detail === 'path is outside the workspace') {
      throw new PluginHostCallError(
        'invalid_params',
        'path must be relative and inside the workspace'
      )
    }
    // Why fixed: a realpath failure may quote a host path the plugin must never learn.
    throw new PluginHostCallError(
      'action_failed',
      'the workspace path could not be resolved',
      undefined,
      detail
    )
  }
}
