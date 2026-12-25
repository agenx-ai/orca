import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import { registerManagedServerActions } from '../../../runtime/hosts/management/managed-server-actions-registry'
import {
  createManagedOrcadActions,
  reclaimManagedOrcadStaleLock,
  restartManagedOrcad,
  type ManagedOrcadActionOptions
} from './managed-orcad-actions'
import { requiredString } from './orcad-runtime-lifecycle-handlers'
import type {
  OrcadManagedEndTerminalsAndUpdateResult,
  OrcadManagedPastLiveTerminals
} from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import type { OrcadUpdateBlockingTerminals } from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import { resolveEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { getManagedOrcadRuntimeStatus } from '../../../managed-server/lifecycle/orcad-runtime-status'
import {
  armOrcadUpdateWhenIdle,
  disarmOrcadUpdateWhenIdle
} from '../../../managed-server/lifecycle/orcad-managed-update-when-idle'
import { listOrcadUpdateBlockingTerminals, orcadHostCall } from './orcad-update-blocking-terminals'
import { endTerminalsAndUpdateOrcad, orcadUpdateWhenIdleDeps } from './orcad-blocked-update-actions'

type PastLiveTerminalsArg =
  | { incumbentVersion?: unknown; uncounted?: unknown; interruptChats?: unknown }
  | undefined

function pastLiveTerminalsArg(
  value: PastLiveTerminalsArg
): OrcadManagedPastLiveTerminals | undefined {
  const incumbentVersion = value?.incumbentVersion
  return value && (typeof incumbentVersion === 'string' || incumbentVersion === null)
    ? {
        incumbentVersion,
        ...(value.uncounted === true ? { uncounted: true as const } : {}),
        ...(value.interruptChats === true ? { interruptChats: true as const } : {})
      }
    : undefined
}

function registerBlockedUpdateHandlers(
  options: ManagedOrcadActionOptions,
  ipc: IpcHandleRegistrar
): void {
  const userDataPath = options.getUserDataPath
  ipc.handle(
    'runtimeEnvironments:listOrcadUpdateBlockingTerminals',
    async (_event, args: { selector: string }): Promise<OrcadUpdateBlockingTerminals> => {
      const selector = requiredString(args?.selector, 'Server')
      const status = await getManagedOrcadRuntimeStatus(userDataPath(), selector)
      return listOrcadUpdateBlockingTerminals(
        orcadHostCall(userDataPath(), status.environmentId),
        status.terminals
      )
    }
  )
  ipc.handle(
    'runtimeEnvironments:endTerminalsAndUpdateOrcad',
    async (
      _event,
      args: { selector: string; handles?: unknown; pastLiveTerminals?: PastLiveTerminalsArg }
    ): Promise<OrcadManagedEndTerminalsAndUpdateResult> =>
      endTerminalsAndUpdateOrcad(options, {
        selector: requiredString(args?.selector, 'Server'),
        handles: Array.isArray(args?.handles)
          ? args.handles.filter(
              (handle): handle is string => typeof handle === 'string' && !!handle
            )
          : [],
        pastLiveTerminals: pastLiveTerminalsArg(args?.pastLiveTerminals)
      })
  )
  ipc.handle(
    'runtimeEnvironments:setOrcadUpdateWhenIdle',
    async (_event, args: { selector: string; armed?: unknown }): Promise<void> => {
      const { id } = await resolveEnvironment(
        userDataPath(),
        requiredString(args?.selector, 'Server')
      )
      if (args?.armed !== true) {
        disarmOrcadUpdateWhenIdle(id)
        return
      }
      armOrcadUpdateWhenIdle(id, orcadUpdateWhenIdleDeps(options))
    }
  )
}

export function registerOrcadRuntimeMaintenanceHandlers(
  options: ManagedOrcadActionOptions,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const actions = createManagedOrcadActions(options)
  // CLI runtime RPC uses these same managedServer actions.
  registerManagedServerActions(actions)
  ipc.handle(
    'runtimeEnvironments:updateOrcad',
    async (
      _event,
      args: {
        selector: string
        force?: boolean
        pastLiveTerminals?: PastLiveTerminalsArg
      }
    ) => {
      return actions.update(
        requiredString(args?.selector, 'Server'),
        args?.force === true,
        pastLiveTerminalsArg(args?.pastLiveTerminals)
      )
    }
  )
  registerBlockedUpdateHandlers(options, ipc)
  ipc.handle('runtimeEnvironments:rollbackOrcad', async (_event, args: { selector: string }) =>
    actions.rollback(requiredString(args?.selector, 'Server'))
  )
  ipc.handle(
    'runtimeEnvironments:recoverOrcad',
    async (_event, args: { selector: string; acceptChangedState?: boolean }) =>
      actions.recover(requiredString(args?.selector, 'Server'), args?.acceptChangedState === true)
  )
  ipc.handle('runtimeEnvironments:restartOrcad', async (_event, args: { selector: string }) =>
    restartManagedOrcad(options, requiredString(args?.selector, 'Server'))
  )
  ipc.handle(
    'runtimeEnvironments:reclaimOrcadStaleLock',
    async (_event, args: { selector: string; yes?: boolean; expectNonce?: string }) =>
      reclaimManagedOrcadStaleLock(
        options,
        requiredString(args?.selector, 'Server'),
        // A confirmation without the checked record's nonce could clear a lock written since.
        args?.yes === true
          ? { yes: true, expectNonce: requiredString(args.expectNonce, 'The checked lock') }
          : { yes: false }
      )
  )
  ipc.handle('runtimeEnvironments:stopOrcad', async (_event, args: { selector: string }) =>
    actions.stop(requiredString(args?.selector, 'Server'))
  )
  ipc.handle('runtimeEnvironments:cancelOrcadStop', async (_event, args: { selector: string }) =>
    actions.cancelStop(requiredString(args?.selector, 'Server'))
  )
  ipc.handle('runtimeEnvironments:forgetOrcad', async (_event, args: { selector: string }) =>
    actions.forget(requiredString(args?.selector, 'Server'))
  )
}
