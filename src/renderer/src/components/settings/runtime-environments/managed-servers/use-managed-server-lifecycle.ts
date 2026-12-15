import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  ORCAD_RECOVERY_CHANGED_STATE_CODE,
  type OrcadManagedRuntimeStatus
} from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import { isTerminalBlockedOrcadUpdate } from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import type { SshManagedServerStatus } from '../../../../../../shared/remote-runtime/ssh/ssh-types'
import {
  getOrcadSshDeployment,
  type PublicKnownRuntimeEnvironment
} from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { ManagedOrcadPreloadApi } from '../../../../../../preload/api/runtime/managed-orcad-api'
import { useMountedRef } from '@/hooks/useMountedRef'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useAppStore } from '@/store/index'
import { managedServerOutcomeLabel } from './managed-server-copy'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import {
  blockedUpdateUpdatesWithoutList,
  useManagedServerBlockedUpdate,
  type ManagedServerBlockedUpdate
} from './use-managed-server-blocked-update'

export {
  blockedUpdateEndHandles,
  blockedUpdateUpdatesWithoutList,
  type ManagedServerBlockedUpdate
} from './use-managed-server-blocked-update'

export type ManagedServerAction =
  | 'update'
  | 'endTerminalsAndUpdate'
  | 'updateWhenIdle'
  | 'cancelUpdateWhenIdle'
  | 'rollback'
  | 'recover'
  | 'restoreSnapshot'
  | 'stop'
  | 'cancelStop'
  | 'forget'

export type ManagedServerLifecycle = {
  status: OrcadManagedRuntimeStatus | null
  statusError: string | null
  recovery: OrcadManagedRuntimeStatus['recovery']
  busy: ManagedServerAction | 'status' | null
  confirmingStop: boolean
  confirmingForget: boolean
  confirmingRestore: boolean
  blockedUpdate: ManagedServerBlockedUpdate | null
  closeBlockedUpdate: () => void
  setConfirmingStop: (value: boolean) => void
  setConfirmingForget: (value: boolean) => void
  setConfirmingRestore: (value: boolean) => void
  loadStatus: () => Promise<void>
  run: (action: ManagedServerAction) => Promise<void>
}

const UPDATE_WHEN_IDLE_REFRESH_MS = 20_000

/** What in a host's server status can change this row; a rebroadcast of the same status is not news. */
function hostServerStatusKey(status: SshManagedServerStatus | undefined): string {
  switch (status?.kind) {
    case undefined:
      return ''
    case 'managed':
      return JSON.stringify([
        status.kind,
        status.environmentId,
        status.update?.state ?? null,
        status.update?.code ?? null,
        status.update?.detail ?? null,
        status.serving?.state ?? null
      ])
    case 'setting-up':
      return JSON.stringify([status.kind, status.phase])
    case 'relay':
      return JSON.stringify([status.kind, status.reason, status.code ?? null])
  }
}

function outcomeMessage(result: Parameters<typeof managedServerOutcomeLabel>[0]): string | null {
  return result.outcome === 'deferred' ||
    result.outcome === 'refused' ||
    result.outcome === 'failed'
    ? managedServerOutcomeLabel(result)
    : null
}

/** The build a deferral says the host ran; undefined when it names none. */
function deferredIncumbent(result: {
  outcome: string
  incumbentVersion?: string | null
}): string | null | undefined {
  return result.outcome === 'deferred' ? result.incumbentVersion : undefined
}

function terminalBlockedCode(result: { outcome: string; code?: string }): string | null {
  return result.outcome === 'deferred' && isTerminalBlockedOrcadUpdate(result.code)
    ? (result.code ?? null)
    : null
}

export function useManagedServerLifecycle({
  api,
  environment,
  onChanged
}: {
  api: ManagedOrcadPreloadApi
  environment: Pick<PublicKnownRuntimeEnvironment, 'id' | 'orcadDeployment'>
  onChanged: () => void
}): ManagedServerLifecycle {
  const mountedRef = useMountedRef()
  // Why the read number: a confirmation opened from a deferral is voided only by a status read begun after it.
  const [statusRead, setStatusRead] = useState<{
    status: OrcadManagedRuntimeStatus | null
    read: number
  }>({ status: null, read: 0 })
  const status = statusRead.status
  const readsStarted = useRef(0)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [busy, setBusy] = useState<ManagedServerAction | 'status' | null>(null)
  const [confirmingStop, setStopConfirmation] = useState(false)
  const [confirmingForget, setForgetConfirmation] = useState(false)
  const [confirmingRestore, setRestoreConfirmation] = useState(false)
  // Why one choke point: the row shows one confirmation, so opening any closes the rest.
  const openConfirmation = (open: 'stop' | 'forget' | 'restore' | null): void => {
    setStopConfirmation(open === 'stop')
    setForgetConfirmation(open === 'forget')
    setRestoreConfirmation(open === 'restore')
  }
  const setConfirmingStop = (value: boolean): void => openConfirmation(value ? 'stop' : null)
  const setConfirmingForget = (value: boolean): void => openConfirmation(value ? 'forget' : null)
  const setConfirmingRestore = (value: boolean): void => openConfirmation(value ? 'restore' : null)

  const fetchStatus = useCallback(
    async (quiet: boolean) => {
      if (!quiet) {
        setBusy('status')
      }
      const read = ++readsStarted.current
      try {
        const next = await api.getStatus({ selector: environment.id })
        if (mountedRef.current) {
          // An older read landing late must not replace a newer one.
          setStatusRead((shown) => (read > shown.read ? { status: next, read } : shown))
          setStatusError(null)
        }
      } catch (error) {
        if (mountedRef.current) {
          setStatusError(readIpcErrorDetail(error) ?? String(error))
        }
      } finally {
        // Only the refresh's own busy: an action that started meanwhile keeps its spinner.
        if (mountedRef.current && !quiet) {
          setBusy((current) => (current === 'status' ? null : current))
        }
      }
    },
    [api, environment.id, mountedRef]
  )
  const loadStatus = useCallback(() => fetchStatus(false), [fetchStatus])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  // An update on connect or from another path settles here: re-read so stale deferrals clear.
  const sshTargetId = getOrcadSshDeployment(environment)?.sshTargetId ?? null
  const hostServerStatus = useAppStore((state) =>
    hostServerStatusKey(
      sshTargetId ? state.sshConnectionStates.get(sshTargetId)?.managedServer : undefined
    )
  )
  const seenHostServerStatus = useRef(hostServerStatus)
  useEffect(() => {
    if (seenHostServerStatus.current === hostServerStatus) {
      return
    }
    seenHostServerStatus.current = hostServerStatus
    void fetchStatus(true)
  }, [fetchStatus, hostServerStatus])

  // The waiting update runs in main; follow it until it lands.
  const updateWhenIdle = status?.updateWhenIdle === true
  useEffect(() => {
    if (!updateWhenIdle) {
      return
    }
    return installWindowVisibilityInterval({
      run: () => void fetchStatus(true),
      intervalMs: UPDATE_WHEN_IDLE_REFRESH_MS
    })
  }, [fetchStatus, updateWhenIdle])

  const {
    blockedUpdate,
    dialogGeneration,
    openBlockedUpdate,
    closeBlockedUpdate,
    runDialogAction,
    endTerminalsAndUpdate
  } = useManagedServerBlockedUpdate({
    api,
    environmentId: environment.id,
    statusRead,
    readsStarted,
    mountedRef
  })

  const runAction = async (action: ManagedServerAction): Promise<void> => {
    const blocked = blockedUpdate
    if ((action === 'endTerminalsAndUpdate' || action === 'updateWhenIdle') && !blocked) {
      return
    }
    // Nothing may be ended until the host has listed what would end; counted terminals may still update, ending none.
    if (
      action === 'endTerminalsAndUpdate' &&
      blocked &&
      !(blocked.terminals && !blocked.listError) &&
      !blockedUpdateUpdatesWithoutList(blocked)
    ) {
      return
    }
    // The build the operator saw running, for results that do not name the one they deferred on.
    const incumbentVersion = blocked?.incumbentVersion ?? status?.activeVersion ?? null
    const generationAtStart = dialogGeneration()
    setBusy(action)
    try {
      const selector = { selector: environment.id }
      if (action === 'updateWhenIdle' || action === 'cancelUpdateWhenIdle') {
        await api.setUpdateWhenIdle({ ...selector, armed: action === 'updateWhenIdle' })
        if (mountedRef.current) {
          closeBlockedUpdate()
        }
        return
      }
      const ended =
        action === 'endTerminalsAndUpdate' && blocked ? await endTerminalsAndUpdate(blocked) : null
      if (action === 'endTerminalsAndUpdate' && !ended) {
        return
      }
      const result = ended
        ? ended.update
        : action === 'update'
          ? await api.update(selector)
          : action === 'rollback'
            ? await api.rollback(selector)
            : action === 'recover' || action === 'restoreSnapshot'
              ? await api.recover({
                  ...selector,
                  acceptChangedState: action === 'restoreSnapshot'
                })
              : action === 'stop'
                ? await api.stop(selector)
                : action === 'forget'
                  ? await api.forget(selector)
                  : await api.cancelStop(selector)
      const updating = action === 'update' || action === 'endTerminalsAndUpdate'
      // A dialog the user closed while it ran stays closed; the result is reported as a toast.
      const dismissed = ended !== null && dialogGeneration() !== generationAtStart
      const blockedCode = updating && !dismissed ? terminalBlockedCode(result) : null
      if (mountedRef.current && updating && !dismissed) {
        if (blockedCode) {
          // Ask again with a fresh list: the host may have started or ended terminals meanwhile.
          const refusal =
            ended && 'reason' in result ? { reason: result.reason, ended: ended.ended } : null
          const named = deferredIncumbent(result)
          openBlockedUpdate(named === undefined ? incumbentVersion : named, blockedCode, refusal)
        } else {
          closeBlockedUpdate()
        }
      }
      const message = blockedCode ? null : outcomeMessage(result)
      if (message) {
        toast.message(message)
      }
      if (
        mountedRef.current &&
        action === 'recover' &&
        result.outcome === 'refused' &&
        'code' in result &&
        result.code === ORCAD_RECOVERY_CHANGED_STATE_CODE
      ) {
        setConfirmingRestore(true)
      }
      onChanged()
    } catch (error) {
      toast.error(readIpcErrorDetail(error) ?? String(error))
    } finally {
      if (mountedRef.current) {
        setBusy(null)
      }
      void loadStatus()
    }
  }

  const run = async (action: ManagedServerAction): Promise<void> => {
    const fromDialog = action === 'endTerminalsAndUpdate' || action === 'updateWhenIdle'
    if (!fromDialog) {
      return runAction(action)
    }
    await runDialogAction(() => runAction(action))
  }

  return {
    status,
    statusError,
    recovery: status?.recovery ?? null,
    busy,
    confirmingStop,
    confirmingForget,
    confirmingRestore,
    blockedUpdate,
    closeBlockedUpdate,
    setConfirmingStop,
    setConfirmingForget,
    setConfirmingRestore,
    loadStatus,
    run
  }
}
