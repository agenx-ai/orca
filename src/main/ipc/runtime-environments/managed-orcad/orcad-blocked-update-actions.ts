/** The blocked-update confirmation's actions: end the confirmed terminals as part of the update, or wait for them to end. */
import type {
  OrcadManagedEndTerminalsAndUpdateResult,
  OrcadManagedEndTerminalsStaleReason,
  OrcadManagedPastLiveTerminals,
  OrcadManagedRuntimeStatus
} from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import {
  censusAfterEndingOrcadTerminals,
  type OrcadUpdateBlockingTerminal,
  type OrcadUpdateBlockingTerminals
} from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import type { OrcadTerminalCensus } from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'
import type { ManagedOrcadUpdateHooks } from '../../../managed-server/lifecycle/orcad-runtime-maintenance'
import {
  getRuntimeSshAccess,
  getOrcadSshDeployment
} from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  listEnvironments,
  resolveEnvironment
} from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { getManagedOrcadRuntimeStatus } from '../../../managed-server/lifecycle/orcad-runtime-status'
import { findIncompleteManagedOrcadMigration } from '../../../managed-server/lifecycle/orcad-managed-migration-status'
import type { OrcadUpdateWhenIdleDeps } from '../../../managed-server/lifecycle/orcad-managed-update-when-idle'
import { isSshUserDisconnected } from '../../../ssh/connection/ssh-user-disconnect'
import { isRuntimeEnvironmentManuallyDisconnected } from '../connectivity/runtime-environment-manual-disconnect'
import {
  asExplicitServerAction,
  updateManagedOrcadFromHere,
  type ManagedOrcadActionOptions
} from './managed-orcad-actions'
import {
  endOrcadUpdateBlockingTerminals,
  listOrcadUpdateBlockingTerminals,
  orcadHostCall,
  readOrcadTerminalInventory,
  type OrcadEndedTerminals
} from './orcad-update-blocking-terminals'

const confirmationsInFlight = new Set<string>()

/** Why the host no longer matches what the user confirmed; null while it still does. */
export function staleBlockedUpdateConfirmation(
  status: Pick<
    OrcadManagedRuntimeStatus,
    'activeVersion' | 'recovery' | 'migration' | 'availableUpdate' | 'deferredUpdate'
  >,
  pastLiveTerminals: OrcadManagedPastLiveTerminals | undefined
): OrcadManagedEndTerminalsStaleReason | null {
  if (!pastLiveTerminals || status.activeVersion !== pastLiveTerminals.incumbentVersion) {
    return 'version-changed'
  }
  if (status.recovery) {
    return 'recovery'
  }
  if (status.migration) {
    return 'migration'
  }
  return status.availableUpdate || status.deferredUpdate ? null : 'no-update'
}

/** Ends the confirmed terminals only under the host lock, once the server stopped admitting terminals and their ending clears the update; nothing ends otherwise. */
export async function endTerminalsAndUpdateOrcad(
  options: ManagedOrcadActionOptions,
  request: {
    selector: string
    handles: readonly string[]
    pastLiveTerminals: OrcadManagedPastLiveTerminals | undefined
  }
): Promise<OrcadManagedEndTerminalsAndUpdateResult> {
  const userDataPath = options.getUserDataPath()
  const { id } = await resolveEnvironment(userDataPath, request.selector)
  if (confirmationsInFlight.has(id)) {
    return { outcome: 'busy' }
  }
  confirmationsInFlight.add(id)
  try {
    return await asExplicitServerAction(userDataPath, id, async () => {
      const status = await getManagedOrcadRuntimeStatus(userDataPath, id)
      const stale = staleBlockedUpdateConfirmation(status, request.pastLiveTerminals)
      if (stale) {
        return { outcome: 'stale', reason: stale }
      }
      const call = orcadHostCall(userDataPath, id)
      let listed: OrcadUpdateBlockingTerminals | null = null
      if (request.handles.length > 0) {
        try {
          listed = await listOrcadUpdateBlockingTerminals(call, status.terminals)
        } catch {
          return { outcome: 'stale', reason: 'list-failed' }
        }
      }
      const confirmed = new Set(request.handles)
      const ending = (blocking: OrcadUpdateBlockingTerminals): OrcadUpdateBlockingTerminal[] =>
        blocking.terminals.filter(
          (terminal) => confirmed.has(terminal.handle) && terminal.fate === 'ends'
        )
      const outcome: { ended: OrcadEndedTerminals | null } = { ended: null }
      const endConfirmedTerminals: NonNullable<
        ManagedOrcadUpdateHooks['endConfirmedTerminals']
      > = async ({ census, clears, stillFenced }) => {
        // Listed again under the closed admission: only what is running now, confirmed and still ending.
        let blocking: OrcadUpdateBlockingTerminals
        try {
          blocking = await listOrcadUpdateBlockingTerminals(call, census)
        } catch {
          // Nothing is ended; the stop's plan then defers on what still runs.
          return false
        }
        const targets = ending(blocking)
        const handles = new Set(targets.map((terminal) => terminal.handle))
        // Judged before any close: an unconfirmed terminal that still holds the update keeps every one running.
        if (
          targets.length === 0 ||
          !clears(censusAfterEndingOrcadTerminals(census, blocking.terminals, handles))
        ) {
          return false
        }
        const ended = await endOrcadUpdateBlockingTerminals(call, targets, undefined, stillFenced)
        outcome.ended = ended
        return ended.closed > 0
      }
      const firstTargets = listed ? ending(listed) : []
      const update = await updateManagedOrcadFromHere(options, id, {
        ...(request.pastLiveTerminals ? { pastLiveTerminals: request.pastLiveTerminals } : {}),
        ...(listed && firstTargets.length > 0
          ? {
              hooks: {
                // Only the first plan counts the confirmed terminals as ended; the stop plans on a fresh recount.
                planCensus: (census: OrcadTerminalCensus) =>
                  censusAfterEndingOrcadTerminals(
                    census,
                    listed.terminals,
                    new Set(firstTargets.map((terminal) => terminal.handle))
                  ),
                endConfirmedTerminals
              }
            }
          : {})
      })
      return {
        outcome: 'attempted',
        update,
        closed: outcome.ended?.closed ?? 0,
        stillRunning: outcome.ended?.stillRunning ?? 0,
        unconfirmed: outcome.ended?.unconfirmed ?? 0,
        notClosed: outcome.ended?.notClosed ?? 0
      }
    })
  } finally {
    confirmationsInFlight.delete(id)
  }
}

/** Whether the user holds this server back: a Disconnect of it or of its SSH host. */
function userHoldsServer(environmentId: string, sshTargetId: string | undefined): boolean {
  return (
    isRuntimeEnvironmentManuallyDisconnected(environmentId) ||
    (sshTargetId !== undefined && isSshUserDisconnected(sshTargetId))
  )
}

/** The waiting update never lifts the user's holds, never dials a held host, and is withdrawn before the switch when cancelled, held or migrating. */
export function orcadUpdateWhenIdleDeps(
  options: ManagedOrcadActionOptions
): OrcadUpdateWhenIdleDeps {
  const userDataPath = options.getUserDataPath
  const managedEnvironment = async (environmentId: string) => {
    const environment = (await listEnvironments(userDataPath())).find(
      (candidate) => candidate.id === environmentId
    )
    return environment && getOrcadSshDeployment(environment) ? environment : null
  }
  return {
    hold: async (environmentId) => {
      const environment = await managedEnvironment(environmentId)
      if (!environment) {
        return 'gone'
      }
      return userHoldsServer(environmentId, getRuntimeSshAccess(environment)?.sshTargetId)
        ? 'held'
        : 'open'
    },
    // Counted as the update counts first, so a finished automation's shell never keeps it waiting.
    status: (environmentId) =>
      getManagedOrcadRuntimeStatus(userDataPath(), environmentId, undefined, {
        releaseFinishedAutomationTerminals: true
      }),
    inventory: async (environmentId) => {
      const read = await readOrcadTerminalInventory(orcadHostCall(userDataPath(), environmentId))
      return read.state === 'read' ? read.inventory : null
    },
    update: async (environmentId, pastLiveTerminals, current) => {
      const environment = await managedEnvironment(environmentId)
      const sshTargetId = environment ? getRuntimeSshAccess(environment)?.sshTargetId : undefined
      return updateManagedOrcadFromHere(options, environmentId, {
        ...(pastLiveTerminals ? { pastLiveTerminals } : {}),
        hooks: {
          // Asked again under the host lock: the user may have disconnected, or a move begun, while it queued.
          withdrawBeforeStop: () => {
            if (!current()) {
              return 'The automatic update was cancelled before the switch.'
            }
            if (userHoldsServer(environmentId, sshTargetId)) {
              return 'The server was disconnected before the switch; the automatic update waits.'
            }
            return findIncompleteManagedOrcadMigration(userDataPath(), environmentId)
              ? 'A migration into this server started before the switch; the automatic update waits.'
              : null
          }
        }
      })
    }
  }
}
