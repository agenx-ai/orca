import { getRuntimeEnvironmentTransportGeneration } from '../../ipc/runtime-environments/connections/runtime-environment-transport-generation'
import { serverClientEventChange } from '../../ipc/runtime-environments/mobile-relay/runtime-environment-change-events'
import { subscribeRuntimeEnvironment } from '../../ipc/runtime-environments/requests/runtime-environment-subscription-routing'
import { subscribeSharedRuntimeClientEvents } from '../../ipc/runtime-environments/subscriptions/shared-runtime-client-events'
import type { RuntimeRpcResponse } from '../../../shared/remote-runtime/rpc/runtime-rpc-envelope'

type CatalogWatch = {
  userDataPath: string
  environmentId: string
  runtimeId: string
  signal: AbortSignal
  show: () => Promise<RuntimeRpcResponse<unknown>>
  sameWorkspace: (result: unknown) => boolean
  onChange: () => void
}

/** A removed workspace can leave an older server's file stream idle after its native lease is gone. */
export function observePairedFileWatchWorkspace(args: CatalogWatch): () => void {
  const { userDataPath, environmentId, runtimeId, signal } = args
  const transportGeneration = getRuntimeEnvironmentTransportGeneration(environmentId)
  let dirty = false
  let rechecking = false
  const check = async (): Promise<void> => {
    rechecking = true
    try {
      while (dirty && !signal.aborted) {
        dirty = false
        const shown = await args.show().catch(() => null)
        if (
          !signal.aborted &&
          shown &&
          (shown.ok
            ? shown._meta.runtimeId !== runtimeId || !args.sameWorkspace(shown.result)
            : shown.error.code === 'selector_not_found' ||
              shown.error.code === 'runtime_environment_changed')
        ) {
          args.onChange()
          return
        }
      }
    } finally {
      rechecking = false
    }
  }
  const shared = subscribeSharedRuntimeClientEvents({
    environmentId,
    transportGeneration,
    openUpstream: (callbacks, upstreamSignal) =>
      subscribeRuntimeEnvironment(
        userDataPath,
        environmentId,
        'runtime.clientEvents.subscribe',
        undefined,
        15_000,
        {
          onEvent: (event) => {
            if (event.type === 'response') {
              callbacks.onResponse(event.response)
              if (!event.response.ok && event.response.error.code === 'method_not_found') {
                callbacks.onClose()
              }
            }
          },
          onClose: callbacks.onClose
        },
        () =>
          !upstreamSignal.aborted &&
          getRuntimeEnvironmentTransportGeneration(environmentId) === transportGeneration,
        upstreamSignal,
        { background: true, wslStart: 'never' }
      ),
    onResponse: (response) => {
      if (!response.ok || signal.aborted || response._meta.runtimeId !== runtimeId) {
        return
      }
      const change = serverClientEventChange(response.result)
      if (change === 'ready' || change === 'worktreesChanged' || change === 'reposChanged') {
        dirty = true
        if (!rechecking) {
          void check()
        }
      }
    },
    onClose: () => undefined
  })
  return shared.close
}
