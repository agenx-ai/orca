import { describe, expect, it } from 'vitest'
import { emptyOrcadActivationRecord } from './orcad-activation-record'
import { planOrcadUpdate, type OrcadUpdateForce } from './orcad-update-plan'
import {
  type OrcadTerminalCensus,
  UNVERIFIABLE_ORCAD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'

const plan = (force: boolean, hostDaemonProtocols?: readonly number[], inProcessSessions = 0) =>
  planOrcadUpdate({
    record: { ...emptyOrcadActivationRecord(), active: '0.1.0+e2c8eab1a4b9' },
    candidateVersion: '0.1.0+8cc9da34df17',
    // An answer from an orcad whose daemon never started.
    census: { ...UNVERIFIABLE_ORCAD_TERMINAL_CENSUS, inProcessSessions, answered: true },
    candidateDaemonProtocol: { protocolVersion: 61, previousProtocolVersions: [60] },
    ...(hostDaemonProtocols ? { hostDaemonProtocols } : {}),
    force
  })

const planCounted = (census: Partial<OrcadTerminalCensus>, force?: OrcadUpdateForce) =>
  planOrcadUpdate({
    record: { ...emptyOrcadActivationRecord(), active: '0.1.0+e2c8eab1a4b9' },
    candidateVersion: '0.1.0+8cc9da34df17',
    census: {
      liveSessions: 2,
      startedSinceActivation: 0,
      daemonProtocolVersion: 61,
      daemonProtocolVersions: [61],
      inProcessSessions: 0,
      answered: true,
      ...census
    },
    candidateDaemonProtocol: { protocolVersion: 61, previousProtocolVersions: [60] },
    ...(force !== undefined ? { force } : {})
  })

describe('planOrcadUpdate with a daemon that cannot answer the census', () => {
  it('lets a forced update past a daemon the candidate proved is not running', () => {
    expect(plan(true, [])).toMatchObject({ action: 'proceed', preservesLiveDaemon: false })
    // Unforced, terminals orcad runs itself may still be live.
    expect(plan(false, [])).toMatchObject({
      action: 'defer',
      code: 'orcad_update_terminal_census_unavailable'
    })
    // A daemon the candidate could not name keeps the forced update deferred.
    expect(plan(true)).toMatchObject({
      action: 'defer',
      code: 'orcad_update_daemon_protocol_unverifiable'
    })
    // Only a census the server answered may be forced past later.
    expect(plan(false, [])).toMatchObject({ forceable: true })
    expect(
      planOrcadUpdate({
        record: { ...emptyOrcadActivationRecord(), active: '0.1.0+e2c8eab1a4b9' },
        candidateVersion: '0.1.0+8cc9da34df17',
        census: UNVERIFIABLE_ORCAD_TERMINAL_CENSUS,
        candidateDaemonProtocol: { protocolVersion: 61, previousProtocolVersions: [60] }
      })
    ).not.toHaveProperty('forceable')
    // Terminals orcad runs itself end with it, so force cannot pass them.
    expect(plan(true, [], 2)).toMatchObject({
      action: 'defer',
      code: 'orcad_update_ends_in_process_terminals'
    })
  })

  it('keeps a live daemon the candidate can attach to when forced past an uncounted census', () => {
    expect(plan(true, [60])).toMatchObject({ action: 'proceed', preservesLiveDaemon: true })
    expect(plan(true, [60, 61])).toMatchObject({ action: 'proceed', preservesLiveDaemon: true })
    // Unforced, the uncounted census still defers.
    expect(plan(false, [60])).toMatchObject({
      action: 'defer',
      code: 'orcad_update_terminal_census_unavailable'
    })
  })

  it('keeps a live daemon past force only when the server reports it runs no terminals itself', () => {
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

  it('refuses a forced update past a live daemon the candidate cannot attach to', () => {
    const decision = plan(true, [52, 61])
    expect(decision).toMatchObject({
      action: 'defer',
      code: 'orcad_update_strands_live_terminals'
    })
    expect(decision).not.toHaveProperty('forceable')
  })

  it('never keeps an unanswered census past force, whatever daemons are alive', () => {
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

describe('planOrcadUpdate with a counted census', () => {
  it('defers counted daemon terminals unless Update anyway carries them across', () => {
    expect(planCounted({})).toMatchObject({
      action: 'defer',
      code: 'orcad_update_terminals_running'
    })
    expect(planCounted({}, 'live-terminals')).toMatchObject({
      action: 'proceed',
      preservesLiveDaemon: true
    })
  })

  it('defers counted in-process terminals even when forced', () => {
    expect(planCounted({ inProcessSessions: 1 }, true)).toMatchObject({
      action: 'defer',
      code: 'orcad_update_ends_in_process_terminals'
    })
  })

  it('defers terminals on a daemon the candidate cannot attach to even when forced', () => {
    expect(
      planCounted({ daemonProtocolVersion: 52, daemonProtocolVersions: [52] }, true)
    ).toMatchObject({ action: 'defer', code: 'orcad_update_strands_live_terminals' })
  })

  it('replaces the daemon once no terminal runs', () => {
    expect(planCounted({ liveSessions: 0 })).toMatchObject({
      action: 'proceed',
      preservesLiveDaemon: false
    })
  })
})
