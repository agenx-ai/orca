import { randomUUID } from 'node:crypto'
import { parseExecutionHostId } from '../../../shared/execution-host/execution-host'
import { isPluginJsonObject } from '../../../shared/plugins/manifest/plugin-json-object'
import type { FileWatchStreamRuntime } from '../../runtime/rpc/methods/files/file-watch-stream-lifecycle'
import type { PluginRuntimeDelegate } from '../workers/host-api/plugin-host-service-bindings'
import type { WorkspaceFileRoute } from '../workers/host-api/plugin-workspace-file-route'
import { isRuntimeSubscriptionReplayResponse } from '../../../shared/remote-runtime/rpc/runtime-subscription-replay'
import { isRuntimeEnvironmentManuallyDisconnected } from '../../ipc/runtime-environments/connectivity/runtime-environment-manual-disconnect'
import {
  getRuntimeEnvironmentTransportGeneration,
  onRuntimeEnvironmentTransportGenerationRetired
} from '../../ipc/runtime-environments/connections/runtime-environment-transport-generation'

export const WATCH_UPDATE_REQUIRED =
  'This Orca server does not support plugin file watching. Update the Orca server for live refresh.'
export const WATCH_UNAVAILABLE = 'Live file refresh is unavailable for this workspace.'

export class PluginFileWatchUnavailable extends Error {}

export type PluginRuntimeFileWatch = (
  route: WorkspaceFileRoute,
  onEvent: (event: unknown) => void,
  signal: AbortSignal,
  options?: { reconnect: boolean; bindRoute: (route: WorkspaceFileRoute) => void }
) => Promise<void>

export function pluginRuntimeFileWatch(
  runtime: FileWatchStreamRuntime,
  userDataPath: string,
  callEnvironment: NonNullable<PluginRuntimeDelegate['callRuntimeEnvironment']>
): PluginRuntimeFileWatch {
  return async (route, emit, signal, options) => {
    if (route.kind === 'local') {
      const { runFileWatchStream } =
        await import('../../runtime/rpc/methods/files/file-watch-stream-lifecycle')
      return runFileWatchStream({
        runtime,
        worktree: route.selector,
        batchCadence: 'interval',
        desktopPluginWatch: true,
        subscriptionId: `plugin-files-watch-${randomUUID()}`,
        emit,
        signal
      })
    }
    const { environmentId } = route
    const reconnect = options?.reconnect === true
    const status = await callEnvironment(environmentId, 'status.get', undefined, {
      signal,
      expectedEnvironmentRuntimeId: reconnect ? undefined : route.runtimeId,
      background: true
    })
    if (
      !status.ok ||
      (!reconnect && route.runtimeId && status._meta.runtimeId !== route.runtimeId)
    ) {
      throw new Error(WATCH_UNAVAILABLE)
    }
    const runtimeId = status._meta.runtimeId
    const { worktreeShowAnswer, worktreePsAnswer } =
      await import('../workers/host-api/plugin-workspace-file-environment-call')
    const pinned = { signal, expectedEnvironmentRuntimeId: runtimeId, background: true } as const
    let selector = route.selector
    const show = () =>
      callEnvironment(
        environmentId,
        'worktree.show',
        { worktree: selector, matchFolderWorkspaces: true },
        pinned
      )
    // A manual reconnect usually reaches the same runtime. Its bound selector still works,
    // including folders that may be filtered out of a host's sidebar/ps listing.
    const sameRuntime = route.runtimeId === runtimeId
    let response = reconnect && !sameRuntime ? undefined : await show()
    const reportedInstance = response?.ok
      ? worktreeShowAnswer.safeParse(response.result).data?.worktree.instanceId
      : undefined
    const requiresLookup =
      !response ||
      (!response.ok && response.error.code === 'selector_not_found') ||
      (route.instanceId && reportedInstance && reportedInstance !== route.instanceId)
    if (reconnect && requiresLookup) {
      if (!route.instanceId) {
        throw new PluginFileWatchUnavailable(WATCH_UNAVAILABLE)
      }
      // Resolve the original durable instance on its original owner, never a raw-id match on another server.
      const answer = await callEnvironment(
        environmentId,
        'worktree.ps',
        { limit: 10_000, supportsWorktreeVisibilitySourceDefaults: true },
        pinned
      )
      if (!answer.ok || answer._meta.runtimeId !== runtimeId) {
        throw new Error(WATCH_UNAVAILABLE)
      }
      const workspaces = worktreePsAnswer.safeParse(answer.result)
      const matching = workspaces.success
        ? workspaces.data.worktrees.filter((row) => row.worktreeInstanceId === route.instanceId)
        : []
      if (matching.length !== 1) {
        throw new PluginFileWatchUnavailable(WATCH_UNAVAILABLE)
      }
      selector = `id:${matching[0].worktreeId}`
      response = await show()
    }
    if (!response) {
      throw new PluginFileWatchUnavailable(WATCH_UNAVAILABLE)
    }
    if (!response.ok) {
      if (response.error.code === 'selector_not_found') {
        throw new PluginFileWatchUnavailable(WATCH_UNAVAILABLE)
      }
      throw new Error(WATCH_UNAVAILABLE)
    }
    if (response._meta.runtimeId !== runtimeId) {
      throw new Error(WATCH_UNAVAILABLE)
    }
    const workspace = worktreeShowAnswer.safeParse(response.result)
    if (
      !workspace.success ||
      `id:${workspace.data.worktree.id}` !== selector ||
      (route.instanceId &&
        (workspace.data.worktree.instanceId ??
          (route.runtimeId || reconnect ? route.instanceId : undefined)) !== route.instanceId) ||
      (workspace.data.worktree.hostId &&
        parseExecutionHostId(workspace.data.worktree.hostId)?.kind !== 'local')
    ) {
      throw new PluginFileWatchUnavailable(WATCH_UNAVAILABLE)
    }
    options?.bindRoute({
      ...route,
      selector,
      runtimeId,
      instanceId: workspace.data.worktree.instanceId ?? route.instanceId
    })
    const { subscribeRuntimeEnvironment } =
      await import('../../ipc/runtime-environments/requests/runtime-environment-subscription-routing')
    const controller = new AbortController()
    const streamSignal = AbortSignal.any([signal, controller.signal])
    let failure: Error | undefined
    let ready = false
    let generation: number | undefined
    const end = (error?: Error): void => {
      failure ??= error
      controller.abort()
    }
    const current = (): boolean =>
      !streamSignal.aborted &&
      !isRuntimeEnvironmentManuallyDisconnected(environmentId) &&
      (generation === undefined ||
        generation === getRuntimeEnvironmentTransportGeneration(environmentId))
    // Explicit shared-control close is silent. Observe retirement independently of transport callbacks.
    const stopRetirement = onRuntimeEnvironmentTransportGenerationRetired((retiredId) => {
      if (retiredId === environmentId && !current()) {
        end(new Error(WATCH_UNAVAILABLE))
      }
    })
    try {
      const subscription = await subscribeRuntimeEnvironment(
        userDataPath,
        route.environmentId,
        'files.watch',
        { worktree: selector, batchCadence: 'interval' },
        15_000,
        {
          onEvent: (event) => {
            if (!current()) {
              return
            }
            generation ??= getRuntimeEnvironmentTransportGeneration(environmentId)
            if (event.type === 'response') {
              const { response } = event
              if (!response.ok) {
                const { code } = response.error
                end(
                  code === 'method_not_found'
                    ? new PluginFileWatchUnavailable(WATCH_UPDATE_REQUIRED)
                    : code === 'selector_not_found' || code === 'ssh_host_not_served'
                      ? new PluginFileWatchUnavailable(WATCH_UNAVAILABLE)
                      : new Error(WATCH_UNAVAILABLE)
                )
              } else if (
                response._meta.runtimeId !== status._meta.runtimeId ||
                (ready && isRuntimeSubscriptionReplayResponse(response))
              ) {
                // A new incarnation or replay can have missed events; reopen and require a fresh baseline.
                end(new Error(WATCH_UNAVAILABLE))
              } else {
                const result = response.result
                if (!ready && isPluginJsonObject(result) && result.type === 'ready') {
                  ready = true
                  emit({ type: 'root', rootPath: workspace.data.worktree.path, reported: true })
                }
                emit(result)
              }
            } else if (event.type === 'error') {
              end(
                event.code === 'method_not_found'
                  ? new PluginFileWatchUnavailable(WATCH_UPDATE_REQUIRED)
                  : new Error(WATCH_UNAVAILABLE)
              )
            }
          },
          onClose: () => end()
        },
        current,
        streamSignal,
        { background: true, wslStart: 'never' }
      )
      generation ??= getRuntimeEnvironmentTransportGeneration(environmentId)
      let stopCatalogObserver: (() => void) | undefined
      try {
        const { observePairedFileWatchWorkspace } =
          await import('./plugin-paired-file-watch-workspace')
        if (!streamSignal.aborted) {
          stopCatalogObserver = observePairedFileWatchWorkspace({
            userDataPath,
            environmentId,
            runtimeId,
            signal: streamSignal,
            show,
            sameWorkspace: (result) => {
              const current = worktreeShowAnswer.safeParse(result)
              return (
                current.success &&
                current.data.worktree.id === workspace.data.worktree.id &&
                current.data.worktree.instanceId === workspace.data.worktree.instanceId &&
                current.data.worktree.path === workspace.data.worktree.path
              )
            },
            onChange: () => end(new Error(WATCH_UNAVAILABLE))
          })
        }
        if (!streamSignal.aborted) {
          await new Promise<void>((resolve) =>
            streamSignal.addEventListener('abort', () => resolve(), { once: true })
          )
        }
      } finally {
        stopCatalogObserver?.()
        subscription.close()
      }
    } catch (error) {
      throw failure ?? error
    } finally {
      stopRetirement()
    }
    if (failure) {
      throw failure
    }
  }
}
