/** Lists the terminals that block a managed host's update and ends the ones the user confirmed, through the host's own RPC. */
import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import type { OrcadTerminalCensus } from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'
import {
  classifyOrcadUpdateBlockingTerminals,
  ORCAD_TERMINAL_INVENTORY_METHOD,
  OrcadTerminalInventorySchema,
  type OrcadListedTerminal,
  type OrcadTerminalInventory,
  type OrcadUpdateBlockingTerminals
} from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import { ORCAD_TERMINAL_INVENTORY_RUNTIME_CAPABILITY } from '../../../../shared/remote-runtime/protocol/orcad-runtime-capabilities'
import {
  CURRENT_ORCAD_DAEMON_PROTOCOL,
  orcadBuildCanAttachDaemon
} from '../../../managed-server/activation/orcad-daemon-protocol-crossing'
import { callRuntimeEnvironment } from '../requests/runtime-environment-transport-routing'

export type OrcadHostCall = (method: string, params: unknown) => Promise<unknown>

const CALL_TIMEOUT_MS = 15_000
const CLOSE_SETTLE_ATTEMPTS = 10
// Why: a closed shell leaves its provider a moment later; poll the host briefly rather than once.
const CLOSE_SETTLE_INTERVAL_MS = 300

export function orcadHostCall(userDataPath: string, environmentId: string): OrcadHostCall {
  return async (method, params) => {
    const response = await callRuntimeEnvironment(
      userDataPath,
      environmentId,
      method,
      params,
      CALL_TIMEOUT_MS
    )
    if (!response.ok) {
      throw new Error(response.error.message)
    }
    return response.result
  }
}

const ListedTerminalsSchema = lazyZodSchema(
  () =>
    z.object({
      terminals: z.array(
        z.object({
          handle: z.string().min(1),
          ptyId: z.string().nullable(),
          worktreePath: z.string(),
          title: z.string().nullable(),
          exitCause: z.unknown().optional()
        })
      )
    }) satisfies z.ZodType<{ terminals: OrcadListedTerminal[] }>
)

const CapabilitiesSchema = lazyZodSchema(() =>
  z.object({ capabilities: z.array(z.string()).optional() })
)

const CloseResultSchema = lazyZodSchema(() =>
  z.object({
    close: z
      .object({
        ptyKilled: z.boolean().optional(),
        ptyStopVerdict: z.enum(['live', 'unverifiable']).optional()
      })
      .optional()
  })
)

async function readListedOrcadTerminals(call: OrcadHostCall): Promise<OrcadListedTerminal[]> {
  return ListedTerminalsSchema.parse(
    await call('terminal.list', { limit: 1000, includePreview: false })
  ).terminals
}

async function hostHasInventory(call: OrcadHostCall): Promise<boolean> {
  const status = CapabilitiesSchema.parse(await call('status.get', undefined))
  return status.capabilities?.includes(ORCAD_TERMINAL_INVENTORY_RUNTIME_CAPABILITY) === true
}

async function readInventory(call: OrcadHostCall): Promise<OrcadTerminalInventory> {
  return OrcadTerminalInventorySchema.parse(await call(ORCAD_TERMINAL_INVENTORY_METHOD, undefined))
}

/** `unsupported` only when the host answered without the capability; any read or parse failure is `failed`. */
export type OrcadTerminalInventoryRead =
  | { state: 'unsupported' }
  | { state: 'failed' }
  | { state: 'read'; inventory: OrcadTerminalInventory }

export async function readOrcadTerminalInventory(
  call: OrcadHostCall
): Promise<OrcadTerminalInventoryRead> {
  try {
    if (!(await hostHasInventory(call))) {
      return { state: 'unsupported' }
    }
    return { state: 'read', inventory: await readInventory(call) }
  } catch {
    return { state: 'failed' }
  }
}

/** Throws when the host cannot list its terminals, or advertises an inventory it could not read: nothing may then be offered for ending. */
export async function listOrcadUpdateBlockingTerminals(
  call: OrcadHostCall,
  census: OrcadTerminalCensus
): Promise<OrcadUpdateBlockingTerminals> {
  const [listed, inventory] = await Promise.all([
    readListedOrcadTerminals(call),
    readOrcadTerminalInventory(call)
  ])
  if (inventory.state === 'failed') {
    throw new Error('The host could not list the terminals its providers run.')
  }
  return classifyOrcadUpdateBlockingTerminals({
    listed,
    census,
    inventory: inventory.state === 'read' ? inventory.inventory : null,
    attaches: (protocol) => orcadBuildCanAttachDaemon(CURRENT_ORCAD_DAEMON_PROTOCOL, protocol)
  })
}

export type OrcadEndedTerminals = {
  /** How many Orca asked the host to close. */
  closed: number
  /** Closed, yet still running after the settle wait. */
  stillRunning: number
  /** Closed, but Orca could not read whether they ended. */
  unconfirmed: number
  /** Left running: the admission fence could have lapsed before Orca reached them. */
  notClosed: number
}

type EndTarget = { handle: string; ptyId: string }

type CloseReceipt = 'stopped' | 'live' | 'unknown'

/** Which targets the host's providers still run; null when the inventory could not say. */
async function stillRunningTargets(
  call: OrcadHostCall,
  targets: readonly EndTarget[]
): Promise<EndTarget[] | null> {
  try {
    const { daemon, inProcess } = await readInventory(call)
    if (!daemon || !inProcess) {
      return null
    }
    const running = new Set([...daemon, ...inProcess].map((entry) => entry.ptyId))
    return targets.filter((target) => running.has(target.ptyId))
  } catch {
    return null
  }
}

async function closeTarget(call: OrcadHostCall, target: EndTarget): Promise<CloseReceipt> {
  try {
    const result = CloseResultSchema.safeParse(
      await call('terminal.close', { terminal: target.handle })
    )
    const close = result.success ? result.data.close : undefined
    return close?.ptyKilled === true
      ? 'stopped'
      : close?.ptyStopVerdict === 'live'
        ? 'live'
        : 'unknown'
  } catch {
    return 'unknown'
  }
}

/** Closes each confirmed terminal; only the host's inventory, or a close's own stop receipt, shows one ended. A pane leaving `terminal.list` proves nothing. */
export async function endOrcadUpdateBlockingTerminals(
  call: OrcadHostCall,
  allTargets: readonly EndTarget[],
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  stillFenced: () => boolean = () => true
): Promise<OrcadEndedTerminals> {
  const receipts = new Map<string, CloseReceipt>()
  const targets: EndTarget[] = []
  // One refusal must not keep the others running; a lapsing fence stops the rest.
  for (const target of allTargets) {
    if (!stillFenced()) {
      break
    }
    targets.push(target)
    receipts.set(target.handle, await closeTarget(call, target))
  }
  const notClosed = allTargets.length - targets.length
  if (targets.length === 0) {
    return { closed: 0, stillRunning: 0, unconfirmed: 0, notClosed }
  }
  let observed: EndTarget[] | null = null
  if (await hostHasInventory(call).catch(() => false)) {
    // A close is not proof the shell exited; the providers no longer running it is.
    for (let attempt = 0; attempt < CLOSE_SETTLE_ATTEMPTS; attempt += 1) {
      if (attempt > 0) {
        await sleep(CLOSE_SETTLE_INTERVAL_MS)
      }
      observed = (await stillRunningTargets(call, targets)) ?? observed
      if (observed?.length === 0) {
        break
      }
    }
  }
  const closed = targets.length
  if (observed) {
    return { closed, stillRunning: observed.length, unconfirmed: 0, notClosed }
  }
  const stillRunning = targets.filter((target) => receipts.get(target.handle) === 'live').length
  const stopped = targets.filter((target) => receipts.get(target.handle) === 'stopped').length
  return { closed, stillRunning, unconfirmed: closed - stillRunning - stopped, notClosed }
}
