import { describe, expect, it, vi } from 'vitest'
import { runFencedStop, type FencedStop } from './orcad-fenced-stop'
import {
  ORCAD_UPDATE_ADMISSION_STOP_BY_MS,
  type OrcadTerminalCensus
} from '../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'

const idle: OrcadTerminalCensus = {
  liveSessions: 0,
  startedSinceActivation: 0,
  daemonProtocolVersion: 61,
  inProcessSessions: 0,
  answered: true
}
const fencedIdle: OrcadTerminalCensus = { ...idle, admissionClosedUntil: 60_000 }

function fence(overrides: Partial<FencedStop<string, string>> = {}) {
  const clock = { now: 0 }
  const releaseIncumbentAdmission = vi.fn(async () => {})
  const stop = vi.fn(async () => 'stopped')
  const value: FencedStop<string, string> = {
    recountCensus: async () => fencedIdle,
    releaseIncumbentAdmission,
    now: () => clock.now,
    refuse: () => null,
    stale: () => 'stale',
    stop,
    stopMayHaveBeenSent: () => true,
    ...overrides
  }
  return { value, clock, releaseIncumbentAdmission, stop }
}

describe('runFencedStop with confirmed terminals to end', () => {
  it('ends none on a server that never reported closing admission', async () => {
    const endConfirmed = vi.fn(async () => true)
    const { value, stop } = fence({ recountCensus: async () => idle, endConfirmed })
    await expect(runFencedStop(value)).resolves.toEqual({ stopped: 'stopped' })
    expect(endConfirmed).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalled()
  })

  it('hands the closes a deadline that lapses before the server fence does', async () => {
    const { value, clock } = fence()
    const seen: boolean[] = []
    value.endConfirmed = async (_census, stillFenced) => {
      seen.push(stillFenced())
      clock.now = ORCAD_UPDATE_ADMISSION_STOP_BY_MS + 1
      seen.push(stillFenced())
      return false
    }
    // Nothing closed: the stop keeps the first count, whose deadline has now passed.
    await expect(runFencedStop(value)).resolves.toEqual({ refused: 'stale' })
    expect(seen).toEqual([true, false])
  })

  it('reopens admission when ending the confirmed terminals throws', async () => {
    const { value, releaseIncumbentAdmission, stop } = fence({
      endConfirmed: async () => {
        throw new Error('host gone')
      }
    })
    await expect(runFencedStop(value)).rejects.toThrow('host gone')
    expect(releaseIncumbentAdmission).toHaveBeenCalledTimes(1)
    expect(stop).not.toHaveBeenCalled()
  })

  it('refuses as stale when the recount after the closes outlives its own deadline', async () => {
    const { value, clock, releaseIncumbentAdmission, stop } = fence()
    let recounts = 0
    value.recountCensus = async () => {
      recounts += 1
      if (recounts === 2) {
        // The recount itself starts the new deadline, then takes longer than it.
        const started = clock.now
        clock.now = started + ORCAD_UPDATE_ADMISSION_STOP_BY_MS + 1
      }
      return fencedIdle
    }
    value.endConfirmed = async () => {
      clock.now = 10_000
      return true
    }
    await expect(runFencedStop(value)).resolves.toEqual({ refused: 'stale' })
    expect(recounts).toBe(2)
    expect(stop).not.toHaveBeenCalled()
    expect(releaseIncumbentAdmission).toHaveBeenCalledTimes(1)
  })
})
