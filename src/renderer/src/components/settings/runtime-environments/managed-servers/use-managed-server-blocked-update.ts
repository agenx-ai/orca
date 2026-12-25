import { useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import {
  isOrcadUncountedTerminalsDeferral,
  isOrcadUpdateChatsDeferral,
  ORCAD_UPDATE_CHATS_RUNNING_CODE,
  ORCAD_UPDATE_CHATS_UNCOUNTED_CODE,
  ORCAD_UPDATE_TERMINALS_RUNNING_CODE,
  type OrcadManagedDeployResult,
  type OrcadManagedPastLiveTerminals,
  type OrcadManagedRuntimeStatus
} from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import type { OrcadUpdateBlockingTerminals } from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import type { ManagedOrcadPreloadApi } from '../../../../../../preload/api/runtime/managed-orcad-api'
import { useTranslate } from '@/i18n/use-translate'
import { endTerminalsOutcomeMessages, staleBlockedUpdateMessage } from './managed-server-copy'

/** An Update that host work deferred, open until the user picks what happens. */
export type ManagedServerBlockedUpdate = {
  /** The build the user saw running; ending terminals and updating is refused if the host moved past it. */
  incumbentVersion: string | null
  /** The deferral counted no daemon terminal, so forcing past it needs full force. */
  uncounted: boolean
  /** The deferral that opened it. */
  code: string
  /** Status reads begun up to this one predate the confirmation and cannot void it. */
  openedAfterRead: number
  /** Null while the host lists them. */
  terminals: OrcadUpdateBlockingTerminals | null
  listError: string | null
  /** Why the last confirmed update still deferred, and how many confirmed terminals it had ended first. */
  endRefusal: { reason: string; ended: BlockedUpdateEnded } | null
}

/** `none`: nothing was closed; `all`: every confirmed terminal is confirmed ended; `partial`: some were closed, not all confirmed ended. */
export type BlockedUpdateEnded = 'none' | 'all' | 'partial'

/** Terminals the confirmed update ends first; kept and unknown ones stay running, and none ends without a list. */
export function blockedUpdateEndHandles(blocked: ManagedServerBlockedUpdate): string[] {
  if (blocked.listError) {
    return []
  }
  return (blocked.terminals?.terminals ?? [])
    .filter((terminal) => terminal.fate === 'ends')
    .map((terminal) => terminal.handle)
}

/** If listing didn't answer, only a chat deferral is evidence that the warning is needed. */
export function blockedUpdateChatSessions(
  blocked: ManagedServerBlockedUpdate
): number | 'running' | null | undefined {
  const count = blocked.terminals?.chatSessions
  if (count !== undefined) {
    return count
  }
  if (blocked.code === ORCAD_UPDATE_CHATS_RUNNING_CODE) {
    return 'running'
  }
  return blocked.code === ORCAD_UPDATE_CHATS_UNCOUNTED_CODE ? null : undefined
}

export function blockedUpdatePastLiveTerminals(
  blocked: ManagedServerBlockedUpdate
): OrcadManagedPastLiveTerminals {
  const chats = blockedUpdateChatSessions(blocked)
  const confirmsUncountedTerminals =
    !isOrcadUpdateChatsDeferral(blocked.code) && (blocked.terminals?.uncounted ?? blocked.uncounted)
  return {
    incumbentVersion: blocked.incumbentVersion,
    ...(confirmsUncountedTerminals ? { uncounted: true as const } : {}),
    ...(chats === 'running' || chats === null || (chats ?? 0) > 0
      ? { interruptChats: true as const }
      : {})
  }
}

/** Chat or counted-terminal deferrals may update after a failed list, without closing terminals. */
export function blockedUpdateUpdatesWithoutList(blocked: ManagedServerBlockedUpdate): boolean {
  return (
    blocked.listError !== null &&
    (isOrcadUpdateChatsDeferral(blocked.code) ||
      blocked.code === ORCAD_UPDATE_TERMINALS_RUNNING_CODE)
  )
}

/** Whether the host still runs what the user is confirming against; another activation, a recovery or a move voids it. Main checks again before ending anything. */
function confirmationHolds(
  blocked: ManagedServerBlockedUpdate,
  { status, read }: { status: OrcadManagedRuntimeStatus | null; read: number }
): boolean {
  // Only a read begun after the confirmation opened can void it; the deferral itself named the build.
  return (
    status === null ||
    read <= blocked.openedAfterRead ||
    (status.activeVersion === blocked.incumbentVersion && !status.recovery && !status.migration)
  )
}

/** Closing is not ending: only closed terminals none of which still runs, unconfirmed or left unclosed count as ended. */
function blockedUpdateEnded(result: {
  closed: number
  stillRunning: number
  unconfirmed: number
  notClosed: number
}): BlockedUpdateEnded {
  if (result.closed === 0) {
    return 'none'
  }
  return result.stillRunning + result.unconfirmed + result.notClosed === 0 ? 'all' : 'partial'
}

// Why module level: React Compiler cannot compile a try/finally without a catch inside a hook.
async function runExclusively(
  inFlight: RefObject<boolean>,
  action: () => Promise<void>
): Promise<boolean> {
  if (inFlight.current) {
    return false
  }
  inFlight.current = true
  try {
    await action()
    return true
  } finally {
    inFlight.current = false
  }
}

export function useManagedServerBlockedUpdate({
  api,
  environmentId,
  statusRead,
  readsStarted,
  mountedRef
}: {
  api: Pick<ManagedOrcadPreloadApi, 'listUpdateBlockingTerminals' | 'endTerminalsAndUpdate'>
  environmentId: string
  /** The status shown, and which read produced it. */
  statusRead: { status: OrcadManagedRuntimeStatus | null; read: number }
  /** How many status reads have begun. */
  readsStarted: RefObject<number>
  mountedRef: RefObject<boolean>
}) {
  const t = useTranslate()
  const [opened, setOpened] = useState<ManagedServerBlockedUpdate | null>(null)
  // Why: a listing that lands after the dialog closed or reopened must not repopulate it.
  const generation = useRef(0)
  // Why a ref: a second click lands before the busy state renders and must not end terminals twice.
  const actionInFlight = useRef(false)
  const blockedUpdate = opened && confirmationHolds(opened, statusRead) ? opened : null

  const closeBlockedUpdate = (): void => {
    generation.current += 1
    setOpened(null)
  }
  // Dropped for good, during render: a voided confirmation must not return with the build it named.
  if (opened !== null && blockedUpdate === null) {
    setOpened(null)
  }

  const openBlockedUpdate = (
    incumbentVersion: string | null,
    code: string,
    endRefusal: ManagedServerBlockedUpdate['endRefusal'] = null
  ): void => {
    const current = ++generation.current
    setOpened({
      incumbentVersion,
      uncounted: isOrcadUncountedTerminalsDeferral(code),
      code,
      openedAfterRead: readsStarted.current,
      terminals: null,
      listError: null,
      endRefusal
    })
    api.listUpdateBlockingTerminals({ selector: environmentId }).then(
      (terminals) => {
        if (mountedRef.current && generation.current === current) {
          setOpened((open) => (open ? { ...open, terminals } : open))
        }
      },
      (error: unknown) => {
        if (mountedRef.current && generation.current === current) {
          const listError = error instanceof Error ? error.message : String(error)
          setOpened((open) => (open ? { ...open, listError } : open))
        }
      }
    )
  }

  /** One dialog action at a time; false when another is still running. */
  const runDialogAction = (action: () => Promise<void>): Promise<boolean> =>
    runExclusively(actionInFlight, action)

  /** The update result for the row to report, or null when the confirmation changed and nothing ran. */
  const endTerminalsAndUpdate = async (
    blocked: ManagedServerBlockedUpdate
  ): Promise<{ update: OrcadManagedDeployResult; ended: BlockedUpdateEnded } | null> => {
    const result = await api.endTerminalsAndUpdate({
      selector: environmentId,
      handles: blockedUpdateEndHandles(blocked),
      pastLiveTerminals: blockedUpdatePastLiveTerminals(blocked)
    })
    if (result.outcome === 'busy') {
      toast.message(
        t(
          'auto.components.settings.managedServers.blockedUpdate.busy',
          'Orca is already ending terminals and updating this server.'
        )
      )
      return null
    }
    if (result.outcome === 'stale') {
      if (!mountedRef.current) {
        return null
      }
      if (result.reason === 'list-failed') {
        const listError = t(
          'auto.components.settings.managedServers.blockedUpdate.relistFailed',
          'the host stopped answering'
        )
        setOpened((open) => (open ? { ...open, listError } : open))
        return null
      }
      closeBlockedUpdate()
      toast.message(staleBlockedUpdateMessage(t))
      return null
    }
    for (const message of endTerminalsOutcomeMessages(result, t)) {
      toast.message(message)
    }
    return { update: result.update, ended: blockedUpdateEnded(result) }
  }

  return {
    blockedUpdate,
    /** Changes whenever the dialog opens or closes; an action compares it to learn the user closed the dialog meanwhile. */
    dialogGeneration: () => generation.current,
    openBlockedUpdate,
    closeBlockedUpdate,
    runDialogAction,
    endTerminalsAndUpdate
  }
}
