import {
  ORCAD_UPDATE_ADMISSION_FENCE_MS,
  ORCAD_UPDATE_ADMISSION_STOP_BY_MS,
  type OrcadTerminalCensus,
  UNVERIFIABLE_ORCAD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'
import type { OrcadTerminalCensusRequestOptions } from '../lifecycle/orcad-terminal-census-client'

/** Only the final count closes terminal admission: the initial update census may precede a long upload. */
export function updateTerminalCounts(
  count: (options: OrcadTerminalCensusRequestOptions) => Promise<OrcadTerminalCensus>
): {
  countFirst: () => Promise<OrcadTerminalCensus>
  recountCensus: (admissionFenceId?: string) => Promise<OrcadTerminalCensus>
  releaseIncumbentAdmission: (admissionFenceId?: string) => Promise<void>
} {
  // Release finished automation shells or scheduled hosts would defer every update; the server restarts anyway.
  const release = { releaseFinishedAutomationTerminals: true }
  return {
    countFirst: () => count(release),
    recountCensus: (admissionFenceId) =>
      count({ ...release, closeAdmissionForMs: ORCAD_UPDATE_ADMISSION_FENCE_MS, admissionFenceId }),
    releaseIncumbentAdmission: async (admissionFenceId) => {
      await count({ closeAdmissionForMs: 0, admissionFenceId })
    }
  }
}

export type FencedStop<Stopped, Refused> = {
  /** Present when the serving slot understands instance-bound admission proof. */
  admissionFenceId?: string
  /** Counts again, closing admission; called under the host lock, so no peer's fence is touched. */
  recountCensus: (admissionFenceId?: string) => Promise<OrcadTerminalCensus>
  releaseIncumbentAdmission: (admissionFenceId?: string) => Promise<void>
  now: () => number
  /** Asked only once the server reported admission closed: ends what the caller confirmed when the count shows that clears the stop, and closes nothing once `stillFenced` turns false. True when it closed any, so the stop recounts. */
  endConfirmed?: (census: OrcadTerminalCensus, stillFenced: () => boolean) => Promise<boolean>
  refuse: (census: OrcadTerminalCensus) => Refused | null
  /** What must land between the count and the stop, such as the journal. */
  prepare?: (admissionDeadline?: number) => Promise<void>
  /** The caller's last word before the stop; a refusal withdraws it with nothing stopped. */
  withdraw?: () => Refused | null
  /** The refusal once the count may have outlived its fence. */
  stale: () => Refused
  /** `stillFenced` is for reads that run before the stop is actually sent. */
  stop: (stillFenced: () => boolean, admissionDeadline?: number) => Promise<Stopped>
  /** Whether the stop may have been sent; if not, the server keeps serving and admission reopens. */
  stopMayHaveBeenSent: (stopped: Stopped) => boolean
}

/** Keep admission closed when a thrown stop may still arrive; otherwise reopen on abort. The server holds admission through exit after receiving the stop. */
export async function runFencedStop<Stopped, Refused>(
  fence: FencedStop<Stopped, Refused>
): Promise<{ refused: Refused } | { stopped: Stopped }> {
  // Start the deadline before recount so it expires before the server's admission fence.
  let stopBy = fence.now() + ORCAD_UPDATE_ADMISSION_STOP_BY_MS
  const { admissionFenceId } = fence
  const reopen = (): Promise<void> =>
    fence.releaseIncumbentAdmission(admissionFenceId).catch(() => {})
  const recount = (): Promise<OrcadTerminalCensus> =>
    fence.recountCensus(admissionFenceId).catch(() => UNVERIFIABLE_ORCAD_TERMINAL_CENSUS)
  let census = await recount()
  // Only a server that reported closing admission keeps new terminals out while these close; older ones never do.
  const fenced = (census.admissionClosedUntil ?? 0) > 0
  if (fence.endConfirmed && fenced) {
    // Why the local deadline, not the server's timestamp: the two clocks may disagree.
    const stillFenced = (): boolean => fence.now() <= stopBy
    let ended: boolean
    try {
      ended = await fence.endConfirmed(census, stillFenced)
    } catch (error) {
      await reopen()
      throw error
    }
    if (ended) {
      // The stop plans on what the host runs now; this count closes admission afresh, so the deadline restarts with it.
      stopBy = fence.now() + ORCAD_UPDATE_ADMISSION_STOP_BY_MS
      census = await recount()
    }
  }
  const refusal = fence.refuse(census)
  if (refusal !== null) {
    await reopen()
    return { refused: refusal }
  }
  const admissionDeadline = admissionFenceId ? census.admissionClosedUntil : undefined
  if (
    admissionFenceId &&
    (admissionDeadline === undefined ||
      admissionDeadline <= 0 ||
      !Number.isSafeInteger(admissionDeadline))
  ) {
    await reopen()
    return { refused: fence.stale() }
  }
  try {
    await fence.prepare?.(admissionDeadline)
  } catch (error) {
    await reopen()
    throw error
  }
  const withdrawn = fence.withdraw?.() ?? null
  if (withdrawn !== null) {
    await reopen()
    return { refused: withdrawn }
  }
  if (fence.now() > stopBy) {
    await reopen()
    return { refused: fence.stale() }
  }
  const stopped = await fence.stop(() => fence.now() <= stopBy, admissionDeadline)
  if (!fence.stopMayHaveBeenSent(stopped)) {
    await reopen()
  }
  return { stopped }
}
