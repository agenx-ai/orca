import type { PluginHostMethodContext } from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'
import type { WorkspaceFileRoute } from './plugin-workspace-file-route'
import {
  PAIRED_WORKSPACE_UNAVAILABLE_MESSAGE,
  callEnvironment,
  callEnvironmentResponse,
  worktreePsAnswer,
  worktreeShowAnswer,
  type WorktreeShowAnswer
} from './plugin-workspace-file-environment-call'

/** How a workspace id names its row on a paired environment; null when malformed. */
type PairedWorkspaceKey =
  | { kind: 'identity'; instanceId: string }
  | { kind: 'id'; workspaceId: string }

/** `identity:wt2:<encodedHost>:<encodedInstance>` -> the durable instance id, else the raw id. */
function pairedWorkspaceKey(workspaceId: string): PairedWorkspaceKey | null {
  if (!workspaceId.startsWith('identity:')) {
    return { kind: 'id', workspaceId }
  }
  const identity = workspaceId.slice('identity:'.length)
  const prefix = 'wt2:'
  if (!identity.startsWith(prefix)) {
    return null
  }
  const rest = identity.slice(prefix.length)
  const separator = rest.indexOf(':')
  if (separator <= 0 || separator === rest.length - 1) {
    return null
  }
  try {
    const instanceId = decodeURIComponent(rest.slice(separator + 1))
    return instanceId ? { kind: 'identity', instanceId } : null
  } catch {
    return null
  }
}

const PAIRED_ROUTE_CACHE_TTL_MS = 10_000

const pairedRouteCache = new Map<string, { route: WorkspaceFileRoute; expiresAt: number }>()
const pairedRouteInFlight = new Map<string, Promise<WorkspaceFileRoute>>()

/**
 * A workspace the local runtime does not hold: scan each paired environment's `worktree.ps` for a
 * row matching the workspace, then confirm it on the environment that answered. Cached briefly
 * because a chunked read resolves the route for every chunk.
 */
export async function resolvePairedWorkspaceRoute(
  ctx: PluginHostMethodContext,
  workspaceId: string
): Promise<WorkspaceFileRoute> {
  const cached = pairedRouteCache.get(workspaceId)
  if (cached) {
    if (cached.expiresAt > Date.now()) {
      return cached.route
    }
    pairedRouteCache.delete(workspaceId)
  }
  const inFlight = pairedRouteInFlight.get(workspaceId)
  if (inFlight) {
    return inFlight
  }
  // Why not cache failures: a disconnected server may answer the next attempt.
  const pending = resolvePairedWorkspaceRouteUncached(ctx, workspaceId)
    .then((route) => {
      pairedRouteCache.set(workspaceId, {
        route,
        expiresAt: Date.now() + PAIRED_ROUTE_CACHE_TTL_MS
      })
      return route
    })
    .finally(() => pairedRouteInFlight.delete(workspaceId))
  pairedRouteInFlight.set(workspaceId, pending)
  return pending
}

type PairedWorkspaceMatch = {
  environmentId: string
  worktreeId: string
  /** The environment runtime that answered the scan; available on every successful response. */
  runtimeId: string
}

async function resolvePairedWorkspaceRouteUncached(
  ctx: PluginHostMethodContext,
  workspaceId: string
): Promise<WorkspaceFileRoute> {
  const key = pairedWorkspaceKey(workspaceId)
  if (!key) {
    throw new PluginHostCallError('unavailable', PAIRED_WORKSPACE_UNAVAILABLE_MESSAGE)
  }
  const listEnvironments = ctx.services.listRuntimeEnvironments
  if (!listEnvironments) {
    throw new PluginHostCallError('unavailable', PAIRED_WORKSPACE_UNAVAILABLE_MESSAGE)
  }
  let environments: { id: string }[]
  try {
    environments = await listEnvironments()
  } catch (error) {
    throw new PluginHostCallError(
      'unavailable',
      PAIRED_WORKSPACE_UNAVAILABLE_MESSAGE,
      undefined,
      error instanceof Error ? error.message : String(error)
    )
  }
  const scans = await Promise.all(
    environments.map((environment) => scanEnvironmentForWorkspace(ctx, environment.id, key))
  )
  const matches = scans.filter((match): match is PairedWorkspaceMatch => match !== null)
  if (matches.length !== 1) {
    throw new PluginHostCallError('unavailable', PAIRED_WORKSPACE_UNAVAILABLE_MESSAGE)
  }
  const match = matches[0]
  const selector = `id:${match.worktreeId}`
  let shown: WorktreeShowAnswer
  try {
    shown = worktreeShowAnswer.parse(
      await callEnvironment(
        ctx,
        match.environmentId,
        'worktree.show',
        { worktree: selector, matchFolderWorkspaces: true },
        { expectedRuntimeId: match.runtimeId }
      )
    )
  } catch (error) {
    throw new PluginHostCallError(
      'unavailable',
      PAIRED_WORKSPACE_UNAVAILABLE_MESSAGE,
      undefined,
      error instanceof Error ? error.message : String(error)
    )
  }
  // Why allow a missing instance id: the scan already matched the durable identity; older
  // runtimes simply do not echo it back.
  if (
    key.kind === 'identity' &&
    shown.worktree.instanceId !== undefined &&
    shown.worktree.instanceId !== key.instanceId
  ) {
    throw new PluginHostCallError('unavailable', PAIRED_WORKSPACE_UNAVAILABLE_MESSAGE)
  }
  return {
    kind: 'runtime',
    environmentId: match.environmentId,
    selector,
    runtimeId: match.runtimeId
  }
}

/** One environment's scan; a disconnected, outdated or failing environment simply holds no match. */
async function scanEnvironmentForWorkspace(
  ctx: PluginHostMethodContext,
  environmentId: string,
  key: PairedWorkspaceKey
): Promise<PairedWorkspaceMatch | null> {
  try {
    const response = await callEnvironmentResponse(
      ctx,
      environmentId,
      'worktree.ps',
      { limit: 10000, supportsWorktreeVisibilitySourceDefaults: true },
      { timeoutMs: 5000 }
    )
    if (!response.ok) {
      return null
    }
    const answer = worktreePsAnswer.safeParse(response.result)
    if (!answer.success) {
      return null
    }
    const row = answer.data.worktrees.find((candidate) =>
      key.kind === 'identity'
        ? candidate.worktreeInstanceId === key.instanceId
        : candidate.worktreeId === key.workspaceId
    )
    return row
      ? { environmentId, worktreeId: row.worktreeId, runtimeId: response._meta.runtimeId }
      : null
  } catch {
    return null
  }
}
