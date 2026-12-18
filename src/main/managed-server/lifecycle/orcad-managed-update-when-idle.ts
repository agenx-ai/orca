/** "Update when idle": wait for the host's terminals and chats, then update without ending them. */
import type {
  OrcadManagedDeployResult,
  OrcadManagedPastLiveTerminals,
  OrcadManagedRuntimeStatus
} from '../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import {
  isAnsweredOrcadTerminalCensus,
  orcadChatSessionsForUpdate,
  type OrcadTerminalCensus
} from '../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'
import {
  isWorkBlockedOrcadUpdate,
  type OrcadTerminalInventory
} from '../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import { errorMessage } from '../../../shared/errors/error-message'
import { ORCAD_ACTIVATION_FENCE_BUSY_CODE } from '../activation/orcad-activation-fence-hold'
import { ORCAD_UPDATE_WITHDRAWN_CODE } from '../activation/orcad-installed-activation'

export type OrcadUpdateWhenIdleDeps = {
  /** `gone` once the server was removed; `held` while the user keeps it or its host disconnected. */
  hold: (environmentId: string) => Promise<'gone' | 'held' | 'open'>
  status: (
    environmentId: string
  ) => Promise<
    Pick<
      OrcadManagedRuntimeStatus,
      'terminals' | 'activeVersion' | 'availableUpdate' | 'deferredUpdate' | 'migration'
    >
  >
  /** The host's terminal inventory; null when it has none or could not list it. */
  inventory: (environmentId: string) => Promise<OrcadTerminalInventory | null>
  /** Updates without lifting the user's holds; right before the switch it withdraws once `current` turns false, the user holds the host, or a migration started. */
  update: (
    environmentId: string,
    pastLiveTerminals: OrcadManagedPastLiveTerminals | undefined,
    current: () => boolean
  ) => Promise<OrcadManagedDeployResult>
  intervalMs?: number
}

const DEFAULT_INTERVAL_MS = 20_000

type Watcher = { timer: ReturnType<typeof setTimeout> | null }

const watchers = new Map<string, Watcher>()
// Why kept past the wait: the row shows why the waiting update stopped, as it would a manual one.
const failures = new Map<string, string>()

/** The update an idle host takes now, or null while terminals or chats may still run. */
export function idleOrcadUpdateRequest(
  census: OrcadTerminalCensus,
  activeVersion: string | null,
  inventory: OrcadTerminalInventory | null
): { pastLiveTerminals?: OrcadManagedPastLiveTerminals } | null {
  if (orcadChatSessionsForUpdate(census) !== 0) {
    return null
  }
  if (census.liveSessions === 0) {
    return {}
  }
  // An uncounted daemon: only the host's own inventory, empty on both sides, shows nothing runs.
  if (
    census.liveSessions === null &&
    isAnsweredOrcadTerminalCensus(census) &&
    census.inProcessSessions === 0 &&
    inventory?.daemon?.length === 0 &&
    inventory.inProcess?.length === 0
  ) {
    return { pastLiveTerminals: { incumbentVersion: activeVersion, uncounted: true } }
  }
  return null
}

export function isOrcadUpdateWhenIdleArmed(environmentId: string): boolean {
  return watchers.has(environmentId)
}

export function disarmOrcadUpdateWhenIdle(environmentId: string): void {
  const watcher = watchers.get(environmentId)
  if (watcher?.timer) {
    clearTimeout(watcher.timer)
  }
  watchers.delete(environmentId)
}

export function orcadUpdateWhenIdleFailure(environmentId: string): string | null {
  return failures.get(environmentId) ?? null
}

/** An update, rollback or recovery landed: nothing is left to wait for, nor to report. */
export function settleOrcadUpdateWhenIdle(environmentId: string): void {
  disarmOrcadUpdateWhenIdle(environmentId)
  failures.delete(environmentId)
}

export function armOrcadUpdateWhenIdle(environmentId: string, deps: OrcadUpdateWhenIdleDeps): void {
  if (watchers.has(environmentId)) {
    return
  }
  failures.delete(environmentId)
  const watcher: Watcher = { timer: null }
  watchers.set(environmentId, watcher)
  schedule(environmentId, watcher, deps)
}

function schedule(environmentId: string, watcher: Watcher, deps: OrcadUpdateWhenIdleDeps): void {
  watcher.timer = setTimeout(
    () => void check(environmentId, watcher, deps),
    deps.intervalMs ?? DEFAULT_INTERVAL_MS
  )
  watcher.timer.unref?.()
}

async function check(
  environmentId: string,
  watcher: Watcher,
  deps: OrcadUpdateWhenIdleDeps
): Promise<void> {
  const current = (): boolean => watchers.get(environmentId) === watcher
  const stop = (): void => {
    if (current()) {
      disarmOrcadUpdateWhenIdle(environmentId)
    }
  }
  try {
    const hold = await deps.hold(environmentId)
    if (hold === 'gone') {
      stop()
      return
    }
    // A Disconnect keeps the wait but never dials the host; the next check asks again.
    if (hold === 'open' && current()) {
      const status = await deps.status(environmentId)
      if (!status.availableUpdate && !status.deferredUpdate) {
        stop()
        return
      }
      // As on connect: restarting during a migration would race its cutover, so the wait goes on.
      if (status.migration) {
        schedule(environmentId, watcher, deps)
        return
      }
      const inventory =
        status.terminals.liveSessions === null && orcadChatSessionsForUpdate(status.terminals) === 0
          ? await deps.inventory(environmentId)
          : null
      const request = idleOrcadUpdateRequest(status.terminals, status.activeVersion, inventory)
      if (
        request &&
        current() &&
        !(await attemptIdleUpdate(environmentId, request, deps, current))
      ) {
        stop()
        return
      }
    }
  } catch (error) {
    // Only reading the hold, status or inventory lands here: an unreachable host keeps the wait.
    console.warn('[managed-orcad] Update-when-idle check failed:', error)
  }
  if (current()) {
    schedule(environmentId, watcher, deps)
  }
}

/** One update attempt; true while host work, or another holder of the host fence, still holds it back. */
async function attemptIdleUpdate(
  environmentId: string,
  request: { pastLiveTerminals?: OrcadManagedPastLiveTerminals },
  deps: OrcadUpdateWhenIdleDeps,
  current: () => boolean
): Promise<boolean> {
  let result: OrcadManagedDeployResult
  try {
    result = await deps.update(environmentId, request.pastLiveTerminals, current)
  } catch (error) {
    // A Disconnect meanwhile postpones the update rather than failing it.
    const hold = await deps.hold(environmentId).catch(() => 'open' as const)
    if (hold !== 'open') {
      return hold === 'held'
    }
    // A failed update is reported like a manual one, and the wait ends.
    if (current()) {
      failures.set(environmentId, errorMessage(error))
    }
    return false
  }
  if (result.outcome !== 'deferred') {
    return false
  }
  // Withdrawn while still armed: a Disconnect or a migration came first, so the next check asks again.
  // A busy fence is another update or recovery running now, as on connect.
  if (
    isWorkBlockedOrcadUpdate(result.code) ||
    result.code === ORCAD_ACTIVATION_FENCE_BUSY_CODE ||
    result.code === ORCAD_UPDATE_WITHDRAWN_CODE
  ) {
    return true
  }
  // Any other deferral ends the wait; the row says why, as for a failure.
  if (current()) {
    failures.set(environmentId, result.reason)
  }
  return false
}

export function resetOrcadUpdateWhenIdleForTests(): void {
  failures.clear()
  for (const environmentId of watchers.keys()) {
    disarmOrcadUpdateWhenIdle(environmentId)
  }
}
