/** The terminals that keep a managed orcad update from going ahead, and what the update does to each. */
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { orcadChatSessionsForUpdate, type OrcadTerminalCensus } from './orcad-terminal-census'
import { isOrcadUpdateChatsDeferral } from './orcad-managed-runtime'

/** Host-admin RPC naming the PTYs orcad's providers run; clients call it only when advertised. */
export const ORCAD_TERMINAL_INVENTORY_METHOD = 'orcad.terminalInventory'

const OrcadTerminalInventoryEntrySchema = lazyZodSchema(() =>
  z.object({
    ptyId: z.string().min(1),
    cwd: z.string().nullable(),
    foregroundProcess: z.string().nullable()
  })
)

export const OrcadTerminalInventorySchema = lazyZodSchema(() =>
  z.object({
    /** PTYs the terminal daemon runs, with the protocol of the generation running each; null when a generation could not list them. */
    daemon: z
      .array(
        OrcadTerminalInventoryEntrySchema.extend({ protocolVersion: z.number().int().positive() })
      )
      .nullable(),
    /** PTYs that end with orcad itself; null when they could not be listed. */
    inProcess: z.array(OrcadTerminalInventoryEntrySchema).nullable()
  })
)

export type OrcadTerminalInventory = z.infer<typeof OrcadTerminalInventorySchema>

/** `kept`: a daemon generation the new build reaches carries it through; `ends`: Orca ends it first; `unknown`: Orca can't tell, so it leaves it running and the update may end it. */
export type OrcadUpdateTerminalFate = 'kept' | 'ends' | 'unknown'

export type OrcadUpdateBlockingTerminal = {
  handle: string
  ptyId: string
  cwd: string | null
  foregroundProcess: string | null
  fate: OrcadUpdateTerminalFate
  /** Where it runs, when the host's inventory or counts prove it. */
  runsIn: 'daemon' | 'in-process' | null
  /** Protocol of the daemon generation running it, when known. */
  daemonProtocol: number | null
}

export type OrcadUpdateBlockingTerminals = {
  terminals: OrcadUpdateBlockingTerminal[]
  /** Running terminals no listed pane names, such as another desktop's; null when uncounted. */
  unlisted: number | null
  /** The daemon could not count its terminals, so none of them is known to survive. */
  uncounted: boolean
  /** Whether the host can ever show it runs no terminals: a count, or an inventory where there is none. */
  idleProvable: boolean
  /** Native chats whose current turns may be interrupted; null when uncounted. */
  chatSessions?: number | null
}

/** What the host's `terminal.list` reports per terminal. */
export type OrcadListedTerminal = {
  handle: string
  ptyId: string | null
  worktreePath: string
  title: string | null
  exitCause?: unknown
}

type Placement = Pick<OrcadUpdateBlockingTerminal, 'fate' | 'runsIn' | 'daemonProtocol'>

function daemonPlacement(protocol: number, attaches: (protocol: number) => boolean): Placement {
  return { fate: attaches(protocol) ? 'kept' : 'ends', runsIn: 'daemon', daemonProtocol: protocol }
}

const UNKNOWN_PLACEMENT: Placement = { fate: 'unknown', runsIn: null, daemonProtocol: null }

/** Older hosts name no terminal's provider; only counts that leave a single answer place a terminal. */
function countedPlacement(
  census: OrcadTerminalCensus,
  attaches: (protocol: number) => boolean
): Placement {
  const { liveSessions, inProcessSessions } = census
  if (liveSessions === null || typeof inProcessSessions !== 'number') {
    return UNKNOWN_PLACEMENT
  }
  if (inProcessSessions > 0 && liveSessions === inProcessSessions) {
    return { fate: 'ends', runsIn: 'in-process', daemonProtocol: null }
  }
  const protocols =
    census.daemonProtocolVersions ??
    (census.daemonProtocolVersion !== null ? [census.daemonProtocolVersion] : [])
  if (inProcessSessions !== 0 || protocols.length === 0) {
    return UNKNOWN_PLACEMENT
  }
  const attached = protocols.filter(attaches)
  const single = protocols.length === 1 ? protocols[0]! : null
  if (attached.length === protocols.length) {
    return { fate: 'kept', runsIn: 'daemon', daemonProtocol: single }
  }
  // Mixed generations: which terminal runs in the unreachable one is unknown.
  return attached.length === 0
    ? { fate: 'ends', runsIn: 'daemon', daemonProtocol: single }
    : UNKNOWN_PLACEMENT
}

export function classifyOrcadUpdateBlockingTerminals(input: {
  listed: readonly OrcadListedTerminal[]
  census: OrcadTerminalCensus
  /** Null from hosts without the inventory method. */
  inventory: OrcadTerminalInventory | null
  /** Whether the new build attaches to a daemon generation speaking this protocol. */
  attaches: (protocol: number) => boolean
}): OrcadUpdateBlockingTerminals {
  const { census, inventory, attaches } = input
  const daemon = inventory?.daemon ? new Map(inventory.daemon.map((e) => [e.ptyId, e])) : null
  const inProcess = inventory?.inProcess
    ? new Map(inventory.inProcess.map((e) => [e.ptyId, e]))
    : null
  // Both halves listed: a terminal in neither runs nowhere the update touches.
  const complete = daemon !== null && inProcess !== null
  const live = input.listed.filter(
    (terminal): terminal is OrcadListedTerminal & { ptyId: string } =>
      Boolean(terminal.ptyId) && terminal.exitCause === undefined
  )
  const terminals = live.flatMap((terminal): OrcadUpdateBlockingTerminal[] => {
    const { ptyId } = terminal
    const inProcessEntry = inProcess?.get(ptyId)
    const daemonEntry = daemon?.get(ptyId)
    if (complete && !inProcessEntry && !daemonEntry) {
      return []
    }
    const placement: Placement = inProcessEntry
      ? { fate: 'ends', runsIn: 'in-process', daemonProtocol: null }
      : daemonEntry
        ? daemonPlacement(daemonEntry.protocolVersion, attaches)
        : inventory
          ? UNKNOWN_PLACEMENT
          : countedPlacement(census, attaches)
    const entry = inProcessEntry ?? daemonEntry
    return [
      {
        handle: terminal.handle,
        ptyId,
        cwd: entry?.cwd || terminal.worktreePath || null,
        foregroundProcess: entry?.foregroundProcess || terminal.title || null,
        ...placement
      }
    ]
  })
  const listedIds = new Set(terminals.map((terminal) => terminal.ptyId))
  const unlisted = complete
    ? [...daemon.keys(), ...inProcess.keys()].filter((ptyId) => !listedIds.has(ptyId)).length
    : census.liveSessions === null
      ? null
      : Math.max(0, census.liveSessions - terminals.length)
  return {
    terminals,
    unlisted,
    uncounted: census.liveSessions === null,
    idleProvable: census.liveSessions !== null || inventory !== null,
    chatSessions: orcadChatSessionsForUpdate(census)
  }
}

/** The census an update plans on once `ending` terminals end; the recount right before the stop checks it held. */
export function censusAfterEndingOrcadTerminals(
  census: OrcadTerminalCensus,
  blocking: readonly OrcadUpdateBlockingTerminal[],
  ending: ReadonlySet<string>
): OrcadTerminalCensus {
  const ended = blocking.filter((terminal) => ending.has(terminal.handle))
  if (ended.length === 0) {
    return census
  }
  const endedInProcess = ended.filter((terminal) => terminal.runsIn === 'in-process').length
  const inProcessSessions =
    typeof census.inProcessSessions === 'number'
      ? Math.max(0, census.inProcessSessions - endedInProcess)
      : census.inProcessSessions
  if (census.liveSessions === null) {
    return { ...census, ...(inProcessSessions !== undefined ? { inProcessSessions } : {}) }
  }
  const liveSessions = Math.max(0, census.liveSessions - ended.length)
  const next: OrcadTerminalCensus = {
    ...census,
    liveSessions,
    ...(inProcessSessions !== undefined ? { inProcessSessions } : {})
  }
  if (typeof inProcessSessions !== 'number') {
    return next
  }
  const remainingDaemon = liveSessions - inProcessSessions
  const remainingKnown = blocking.filter(
    (terminal) =>
      !ending.has(terminal.handle) && terminal.runsIn === 'daemon' && terminal.daemonProtocol
  )
  // A generation drops out only when every terminal left is placed in another one.
  const protocols =
    remainingDaemon <= 0
      ? []
      : remainingKnown.length >= remainingDaemon
        ? [...new Set(remainingKnown.map((terminal) => terminal.daemonProtocol!))].sort(
            (a, b) => a - b
          )
        : null
  if (protocols === null) {
    return next
  }
  return {
    ...next,
    daemonProtocolVersion: protocols.length === 1 ? protocols[0]! : null,
    ...(census.daemonProtocolVersions !== undefined ? { daemonProtocolVersions: protocols } : {})
  }
}

/** Deferrals caused by terminals on the host, which Orca can list and end or wait out. */
const TERMINAL_BLOCKED_UPDATE_CODES: ReadonlySet<string> = new Set([
  'orcad_update_terminals_running',
  'orcad_update_terminal_census_unavailable',
  'orcad_update_strands_live_terminals',
  'orcad_update_daemon_protocol_unverifiable',
  'orcad_update_ends_in_process_terminals'
])

/** Deferrals caused by work on the host, which the operator can review or wait out. */
export function isWorkBlockedOrcadUpdate(code: string | undefined): boolean {
  return (
    code !== undefined &&
    (TERMINAL_BLOCKED_UPDATE_CODES.has(code) || isOrcadUpdateChatsDeferral(code))
  )
}
