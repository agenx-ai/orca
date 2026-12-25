import { describe, expect, it } from 'vitest'
import { emptyOrcadActivationRecord } from './orcad-activation-record'
import { planOrcadUpdate } from './orcad-update-plan'
import {
  type OrcadTerminalCensus,
  UNVERIFIABLE_ORCAD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'

const plan = (force: boolean, hostDaemonProtocols?: readonly number[], inProcessSessions = 0) =>
  planOrcadUpdate({
    record: { ...emptyOrcadActivationRecord(), active: '0.1.0+e2c8eab1a4b9' },
    candidateVersion: '0.1.0+8cc9da34df17',
    // An answer from an orcad whose daemon could not count its terminals.
    census: { ...UNVERIFIABLE_ORCAD_TERMINAL_CENSUS, inProcessSessions, answered: true },
    candidateDaemonProtocol: { protocolVersion: 61, previousProtocolVersions: [60] },
    ...(hostDaemonProtocols ? { hostDaemonProtocols } : {}),
    force
  })

describe('planOrcadUpdate forced past an uncounted census', () => {
  it('keeps a live daemon the candidate can attach to', () => {
    expect(plan(true, [60])).toMatchObject({ action: 'proceed', preservesLiveDaemon: true })
    expect(plan(true, [60, 61])).toMatchObject({ action: 'proceed', preservesLiveDaemon: true })
    // Unforced, the uncounted census still defers.
    expect(plan(false, [60])).toMatchObject({
      action: 'defer',
      code: 'orcad_update_terminal_census_unavailable'
    })
  })

  it('keeps a live daemon only when the server reports it runs no terminals itself', () => {
    const forced = (census: Partial<OrcadTerminalCensus>, hostDaemonProtocols?: number[]) =>
      planOrcadUpdate({
        record: { ...emptyOrcadActivationRecord(), active: '0.1.0+e2c8eab1a4b9' },
        candidateVersion: '0.1.0+8cc9da34df17',
        census: { ...UNVERIFIABLE_ORCAD_TERMINAL_CENSUS, answered: true, ...census },
        candidateDaemonProtocol: { protocolVersion: 61, previousProtocolVersions: [60] },
        ...(hostDaemonProtocols ? { hostDaemonProtocols } : {}),
        force: true
      })
    // A missing or null in-process count is not zero, whether the candidate or the census names the daemon.
    for (const inProcess of [{}, { inProcessSessions: null }]) {
      expect(forced(inProcess, [60])).toMatchObject({
        action: 'defer',
        code: 'orcad_update_terminal_census_unavailable'
      })
      expect(forced({ ...inProcess, daemonProtocolVersion: 61 })).toMatchObject({
        action: 'defer',
        code: 'orcad_update_terminal_census_unavailable'
      })
    }
    expect(forced({ inProcessSessions: 0, daemonProtocolVersion: 61 })).toMatchObject({
      action: 'proceed',
      preservesLiveDaemon: true
    })
  })

  it('needs a known liveRelays count to proceed with no daemon even under full force', () => {
    const noDaemon = (extra: Partial<OrcadTerminalCensus>, force: boolean | undefined) =>
      planOrcadUpdate({
        record: { ...emptyOrcadActivationRecord(), active: '0.1.0+e2c8eab1a4b9' },
        candidateVersion: '0.1.0+8cc9da34df17',
        census: {
          ...UNVERIFIABLE_ORCAD_TERMINAL_CENSUS,
          inProcessSessions: 0,
          answered: true,
          ...extra
        },
        candidateDaemonProtocol: { protocolVersion: 61, previousProtocolVersions: [60] },
        hostDaemonProtocols: [],
        force
      })
    expect(noDaemon({ liveRelays: 0 }, true)).toMatchObject({
      action: 'proceed',
      preservesLiveDaemon: false
    })
    expect(noDaemon({}, true)).toMatchObject({
      action: 'proceed',
      preservesLiveDaemon: false
    })

    const rejected = noDaemon({ liveRelays: null }, true)
    expect(rejected).toMatchObject({
      action: 'defer',
      code: 'orcad_update_daemon_protocol_unverifiable'
    })
    expect(rejected).not.toHaveProperty('forceable')

    // Without full force, a known count still offers the confirmation; null does not.
    expect(noDaemon({ liveRelays: 0 }, undefined)).toMatchObject({
      action: 'defer',
      code: 'orcad_update_terminal_census_unavailable',
      forceable: true
    })
    expect(noDaemon({}, undefined)).toMatchObject({
      action: 'defer',
      code: 'orcad_update_terminal_census_unavailable',
      forceable: true
    })
    const uncounted = noDaemon({ liveRelays: null }, undefined)
    expect(uncounted).toMatchObject({
      action: 'defer',
      code: 'orcad_update_terminal_census_unavailable'
    })
    expect(uncounted).not.toHaveProperty('forceable')
  })

  it('refuses a live daemon the candidate cannot attach to', () => {
    const decision = plan(true, [52, 61])
    expect(decision).toMatchObject({
      action: 'defer',
      code: 'orcad_update_strands_live_terminals'
    })
    expect(decision).not.toHaveProperty('forceable')
  })

  it('never keeps an unanswered census, whatever daemons are alive', () => {
    expect(
      planOrcadUpdate({
        record: { ...emptyOrcadActivationRecord(), active: '0.1.0+e2c8eab1a4b9' },
        candidateVersion: '0.1.0+8cc9da34df17',
        census: UNVERIFIABLE_ORCAD_TERMINAL_CENSUS,
        candidateDaemonProtocol: { protocolVersion: 61, previousProtocolVersions: [60] },
        hostDaemonProtocols: [61],
        force: true
      })
    ).toMatchObject({ action: 'defer', code: 'orcad_update_daemon_protocol_unverifiable' })
  })
})
