import { z } from 'zod'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { captureRuntimeFileMutationExpectation } from '../../../runtime/files/file-mutation-expectation'
import type { PluginHostMethodContext } from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'
import { pluginHostEffect as effect, pluginHostRpc as rpc } from './plugin-host-runtime-call'
import type { WorkspaceFileRoute } from './plugin-workspace-file-route'

export const WORKSPACE_FILES_UPDATE_REQUIRED_MESSAGE =
  'This workspace is on an Orca server without plugin file access. Update the Orca server and try again.'
export const TOO_LARGE_MESSAGE = 'the file is too large for this method'
export const PAIRED_WORKSPACE_UNAVAILABLE_MESSAGE =
  'This workspace is not available on this Orca host. Connect the paired Orca server that owns it and try again.'
export const SSH_WORKSPACE_UNAVAILABLE_MESSAGE =
  'Files in this workspace are served by a paired Orca server; connect to that host.'

export const worktreeShowAnswer = lazyZodSchema(() =>
  z.object({
    worktree: z.object({
      id: z.string(),
      path: z.string(),
      hostId: z.string().nullable().optional(),
      /** Set when a paired runtime transports operations to `hostId`, whatever host that names. */
      runtimeOwnerEnvironmentId: z.string().nullable().optional(),
      /** The worktree's durable instance id; absent on runtimes that predate it. */
      instanceId: z.string().optional()
    })
  })
)
export type WorktreeShowAnswer = z.infer<typeof worktreeShowAnswer>

export const worktreePsAnswer = lazyZodSchema(() =>
  z.object({
    worktrees: z.array(
      z.object({
        worktreeId: z.string(),
        worktreeInstanceId: z.string().optional()
      })
    )
  })
)
const statusAnswer = lazyZodSchema(() => z.object({ capabilities: z.array(z.string()).optional() }))

type EnvironmentCallOptions = {
  cleanup?: boolean
  timeoutMs?: number
  expectedRuntimeId?: string
}

/** The full envelope, so a discovery scan can read `_meta.runtimeId`; callers map its errors. */
export async function callEnvironmentResponse(
  ctx: PluginHostMethodContext,
  environmentId: string,
  method: string,
  params: unknown,
  options: EnvironmentCallOptions = {}
): Promise<RuntimeRpcResponse<unknown>> {
  const call = ctx.services.callRuntimeEnvironment
  if (!call) {
    throw new PluginHostCallError('unavailable', 'paired Orca servers are not available here')
  }
  if (!options.cleanup) {
    ctx.scope.assertActive()
  }
  try {
    // Why no signal on cleanup: the call's own abort must not cancel the cleanup that follows it.
    const callOptions = {
      ...(options.cleanup || !ctx.scope.signal ? {} : { signal: ctx.scope.signal }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.expectedRuntimeId
        ? { expectedEnvironmentRuntimeId: options.expectedRuntimeId }
        : {})
    }
    return await call(
      environmentId,
      method,
      params,
      Object.keys(callOptions).length > 0 ? callOptions : undefined
    )
  } catch (error) {
    throw new PluginHostCallError(
      'unavailable',
      'the paired Orca server could not be reached',
      undefined,
      error instanceof Error ? error.message : String(error)
    )
  }
}

export async function callEnvironment(
  ctx: PluginHostMethodContext,
  environmentId: string,
  method: string,
  params: unknown,
  options: EnvironmentCallOptions = {}
): Promise<unknown> {
  const response = await callEnvironmentResponse(ctx, environmentId, method, params, options)
  if (response.ok) {
    return response.result
  }
  const { code, message } = response.error
  if (code === 'method_not_found') {
    throw new PluginHostCallError('unavailable', WORKSPACE_FILES_UPDATE_REQUIRED_MESSAGE)
  }
  if (code === 'selector_not_found') {
    throw new PluginHostCallError('action_failed', 'no workspace has this id')
  }
  if (code === 'runtime_environment_changed' || code === 'runtime_manually_disconnected') {
    throw new PluginHostCallError('unavailable', message)
  }
  if (message === 'invalid_relative_path') {
    throw new PluginHostCallError(
      'invalid_params',
      'path must be relative and inside the workspace'
    )
  }
  if (message === 'file_too_large' || /\btoo large\b/i.test(message)) {
    throw new PluginHostCallError('too_large', TOO_LARGE_MESSAGE)
  }
  // Why fixed: a remote refusal may quote a host path the plugin must never learn.
  throw new PluginHostCallError(
    'action_failed',
    'Orca could not complete this file operation',
    undefined,
    message
  )
}

/** A call that reads or writes through the host that owns the workspace. */
export async function callRoute(
  route: WorkspaceFileRoute,
  ctx: PluginHostMethodContext,
  method: string,
  params: unknown
): Promise<unknown> {
  if (route.kind === 'runtime') {
    return callEnvironment(
      ctx,
      route.environmentId,
      method,
      params,
      route.runtimeId ? { expectedRuntimeId: route.runtimeId } : {}
    )
  }
  return rpc(ctx.services)(method, params, ctx.scope.signal ? { signal: ctx.scope.signal } : {})
}

/**
 * A best-effort release after a failed begin: it skips approval rechecks and carries no signal,
 * which would already be aborted, so a staged save never strands its temp file and quota.
 */
export async function callCleanup(
  route: WorkspaceFileRoute,
  ctx: PluginHostMethodContext,
  method: string,
  params: unknown
): Promise<void> {
  try {
    await (route.kind === 'runtime'
      ? callEnvironment(ctx, route.environmentId, method, params, {
          cleanup: true,
          ...(route.runtimeId ? { expectedRuntimeId: route.runtimeId } : {})
        })
      : ctx.services.runtimeRpc?.(method, params))
  } catch {
    // Why swallowed: cleanup must not replace the error that caused it.
  }
}

/** A top-level mutation: pins the host and records who acts, on local and paired endpoints. */
export async function callMutation(
  route: WorkspaceFileRoute,
  ctx: PluginHostMethodContext,
  method: string,
  params: Record<string, unknown>
): Promise<unknown> {
  if (route.kind === 'runtime') {
    return callEnvironment(
      ctx,
      route.environmentId,
      method,
      {
        ...params,
        // The server must write on itself, never forward the mutation to another host.
        expectedExecutionHostId: LOCAL_EXECUTION_HOST_ID
      },
      route.runtimeId ? { expectedRuntimeId: route.runtimeId } : {}
    )
  }
  return effect(ctx, method, {
    ...params,
    ...captureRuntimeFileMutationExpectation(route.hostId)
  })
}

export async function assertRemoteCapabilities(
  route: WorkspaceFileRoute,
  ctx: PluginHostMethodContext,
  required: readonly string[]
): Promise<void> {
  if (route.kind !== 'runtime') {
    return
  }
  const status = statusAnswer.safeParse(
    await callEnvironment(
      ctx,
      route.environmentId,
      'status.get',
      undefined,
      route.runtimeId ? { expectedRuntimeId: route.runtimeId } : {}
    )
  )
  const capabilities = status.success ? (status.data.capabilities ?? []) : []
  if (!required.every((capability) => capabilities.includes(capability))) {
    throw new PluginHostCallError('unavailable', WORKSPACE_FILES_UPDATE_REQUIRED_MESSAGE)
  }
}
