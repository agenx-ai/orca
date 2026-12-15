import type * as ExecCommandModule from '../../ssh/remote-exec/remote-exec-command'
import type * as RecordFile from './orcad-remote-record-file'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../ssh/remote-exec/remote-exec-command', async (importOriginal) => ({
  ...(await importOriginal<typeof ExecCommandModule>()),
  execCommand: vi.fn()
}))
vi.mock('../../../shared/shell/launch/shell-argument-quoting', () => ({
  quotePosixShell: (s: string) => `'${s}'`
}))
vi.mock('./remote-install-lock', () => ({
  acquireInstallLock: vi.fn().mockResolvedValue(undefined),
  isRelayInstallLockStale: vi.fn().mockResolvedValue(false),
  RemoteInstallLockBusyError: class extends Error {},
  RELAY_INSTALL_LOCK_NAME: '.install-lock'
}))
vi.mock('./remote-install-transfers', () => ({
  uploadRemoteInstallDirectory: vi.fn().mockResolvedValue(undefined),
  writeRemoteInstallFile: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('./orcad-remote-record-file', async (importOriginal) => ({
  ...(await importOriginal<typeof RecordFile>()),
  writeAtomicOrcadRemoteRecord: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('./orcad-remote-node-runtime', () => ({
  ensureRemoteOrcadNodeRuntime: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('./orcad-local-build-hash', () => ({
  computeLocalOrcadBuildHash: () => 'abc123def4567890'
}))

import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { writeAtomicOrcadRemoteRecord } from './orcad-remote-record-file'
import { deployOrcad, type OrcadDeployOptions } from './orcad-remote-deploy'
import {
  emptyOrcadActivationRecord,
  withActivatedVersion
} from '../activation/orcad-activation-record'

import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { isReadinessRead } from '../activation/orcad-activation-host-test-harness'
import { isSnapshotCaptureCommand } from '../activation/testing/orcad-snapshot-capture-command'
import { NODE_RUNTIME_PIN } from '../../../shared/node-runtime/node-runtime-pin'
import type { OrcadTerminalCensus } from '../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'

const mockExec = vi.mocked(execCommand)
const NEW_VERSION = '0.2.0+bb0100000000'
const OLD_VERSION = '0.1.0+aa01'

vi.mock('./remote-versioned-install', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readLocalFullVersion: () => '0.2.0+bb0100000000',
  isRemoteInstallComplete: vi.fn().mockResolvedValue(false),
  finalizeInstall: vi.fn().mockResolvedValue(undefined),
  abandonInstall: vi.fn().mockResolvedValue(undefined)
}))

function readyLine(overrides: {
  version?: string
  buildHash?: string
  daemonState?: 'live' | 'degraded' | 'absent'
  selfTestOk?: boolean
}): string {
  return JSON.stringify({
    type: 'orca_server_ready',
    schemaVersion: 1,
    runtimeId: 'r1',
    boundEndpoint: 'ws://127.0.0.1:7777',
    advertisedEndpoint: null,
    managedWslCliReconciliation: 'settled',
    pairing: { available: false, reason: 'disabled_by_operator', guidance: 'n/a' },
    health: {
      buildHash: overrides.buildHash ?? 'abc123def4567890',
      buildVersion: overrides.version ?? NEW_VERSION,
      nodeVersion: '20.11.0',
      nodeAbi: '115',
      platform: 'linux',
      arch: 'x64',
      pid: 1,
      terminalDaemon: {
        state: overrides.daemonState ?? 'live',
        ownsFreshSessions: (overrides.daemonState ?? 'live') === 'live',
        pid: 2,
        buildVersion: NEW_VERSION,
        entryPath: '/x/daemon-entry.js',
        protocolVersion: 3,
        selfTest: {
          ok: overrides.selfTestOk ?? true,
          coverage: 'pty-spawn',
          verdict: (overrides.selfTestOk ?? true) ? 'healthy' : 'pty-spawn-unhealthy',
          durationMs: 5
        }
      }
    }
  })
}

type HostScript = {
  activationRecord: string
  readiness: Record<string, string>
  log: string[]
  /** An Error is thrown, as when the preflight command fails instead of answering. */
  preflightResult?: string | Error
  snapshotResult?: string
  comparisonResult?: string
  candidateStopResult?: string
  orcadLog?: string
  /** What the candidate's daemon probe finds, when it is asked. */
  liveDaemonProtocols?: number[] | null
}

function scriptHost(script: HostScript): void {
  mockExec.mockImplementation(async (_conn, command: string) => {
    const text = String(command)
    if (text.startsWith('tail -c')) {
      return script.orcadLog ?? ''
    }
    if (text.includes('__ORCAD_RECORD_PRESENT__') && text.includes('orcad-active.json')) {
      return script.activationRecord
        ? `__ORCAD_RECORD_PRESENT__\n${script.activationRecord}`
        : '__ORCAD_RECORD_ABSENT__\n'
    }
    if (text.includes('__ORCAD_RECORD_PRESENT__') && text.includes('transaction.json')) {
      return '__ORCAD_RECORD_ABSENT__\n'
    }
    if (text.includes('__ORCAD_BUILD_HASH__')) {
      return '__ORCAD_BUILD_HASH__ abc123def4567890\n'
    }
    if (text.includes('orcad.lock') && text.includes('orca-runtime.json')) {
      return 'CLEAR'
    }
    if (text.includes('.orcad-readiness') && isReadinessRead(text)) {
      const version = Object.keys(script.readiness).find((v) => text.includes(v))
      return version ? script.readiness[version] : ''
    }
    if (text.includes('--orcad-profile-state-preflight')) {
      script.log.push('preflight')
      if (script.preflightResult instanceof Error) {
        throw script.preflightResult
      }
      return (
        script.preflightResult ??
        JSON.stringify({
          type: 'orca_profile_state_ready',
          nonce: text.match(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/)?.[0],
          runtime: 'node',
          runtimeVersion: NODE_RUNTIME_PIN.version,
          sqliteVersion: '3.51.0',
          artifactVersion: NEW_VERSION,
          revision: 1,
          ...(script.liveDaemonProtocols !== undefined && text.includes("'/home/u/.orca'")
            ? { liveDaemonProtocols: script.liveDaemonProtocols }
            : {})
        })
      )
    }
    if (text.includes('nohup')) {
      script.log.push(`launch:${text.includes(NEW_VERSION) ? NEW_VERSION : OLD_VERSION}`)
      return '9999'
    }
    if (text.includes('kill -TERM')) {
      script.log.push(`stop:${text.includes(NEW_VERSION) ? NEW_VERSION : OLD_VERSION}`)
      return text.includes(NEW_VERSION) ? (script.candidateStopResult ?? 'STOPPED') : 'STOPPED'
    }
    if (isSnapshotCaptureCommand(text)) {
      script.log.push('snapshot')
      return script.snapshotResult ?? 'CAPTURED'
    }
    if (text.includes('verdict=UNCHANGED')) {
      script.log.push('compare-state')
      return script.comparisonResult ?? 'UNCHANGED'
    }
    return ''
  })
}

function options(overrides: Partial<OrcadDeployOptions> = {}): OrcadDeployOptions {
  const census = overrides.census ?? {
    liveSessions: 0,
    startedSinceActivation: 0,
    daemonProtocolVersion: 3
  }
  return {
    conn: Object.create(null),
    host: getRemoteHostPlatform('linux-x64'),
    remoteHome: '/home/u',
    localOrcadDir: '/local/out/orcad',
    target: 'linux-x64-glibc',
    nodePath: '/usr/bin/node',
    userDataDir: '/home/u/.orca',
    bindHost: '127.0.0.1',
    port: 7777,
    census,
    // An unchanged recount unless a test opens a terminal during the upload.
    recountCensus: async () => census,
    releaseIncumbentAdmission: async () => {},
    readinessTimeoutMs: 50,
    sleep: async () => {},
    now: () => new Date('2026-02-02T00:00:00.000Z'),
    ...overrides
  }
}

const ACTIVE_OLD = JSON.stringify(
  withActivatedVersion(emptyOrcadActivationRecord(), OLD_VERSION, null, new Date(0))
)

describe('deployOrcad ending confirmed terminals', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('ends confirmed terminals only once admission closed and ending them clears the stop', async () => {
    const script: HostScript = {
      activationRecord: ACTIVE_OLD,
      readiness: { [NEW_VERSION]: readyLine({}) },
      log: []
    }
    scriptHost(script)
    const counts = (liveSessions: number, inProcessSessions: number) => ({
      liveSessions,
      inProcessSessions,
      startedSinceActivation: 0,
      daemonProtocolVersion: 61,
      daemonProtocolVersions: [61],
      // The server's receipt for closing admission; without it nothing would be ended.
      admissionClosedUntil: 60_000,
      answered: true as const
    })
    const run = (recounts: ReturnType<typeof counts>[], gone: ReturnType<typeof counts>) => {
      const onSwitching = vi.fn()
      const recountCensus = async () => {
        script.log.push('recount')
        return recounts.shift() ?? gone
      }
      // The caller subtracts what it would end and asks whether that clears the stop.
      const endConfirmedTerminals = vi.fn(async ({ clears }) => {
        if (!clears(gone)) {
          return false
        }
        script.log.push('end')
        return true
      })
      const result = deployOrcad(
        options({
          census: counts(0, 0),
          force: 'live-terminals',
          recountCensus,
          endConfirmedTerminals,
          onSwitching
        })
      )
      return { result, onSwitching, endConfirmedTerminals }
    }
    // An unconfirmed in-process terminal would still hold the stop: nothing is ended.
    const held = run([counts(2, 2)], counts(1, 1))
    expect(await held.result).toMatchObject({ code: 'orcad_update_ends_in_process_terminals' })
    expect(script.log).toEqual(['preflight', 'recount'])
    expect(held.onSwitching).not.toHaveBeenCalled()

    // Only the confirmed terminal runs: it ends, and the stop plans on a fresh, unsubtracted recount.
    script.log = []
    const cleared = run([counts(1, 1), counts(0, 0)], counts(0, 0))
    expect(await cleared.result).toMatchObject({ outcome: 'installed-and-activated' })
    expect(script.log.slice(0, 5)).toEqual([
      'preflight',
      'recount',
      'end',
      'recount',
      `stop:${OLD_VERSION}`
    ])
    expect(cleared.onSwitching).toHaveBeenCalledTimes(1)
  })

  it('defers after ending confirmed terminals when the recount shows another one holding the stop', async () => {
    const script: HostScript = {
      activationRecord: ACTIVE_OLD,
      readiness: { [NEW_VERSION]: readyLine({}) },
      log: []
    }
    scriptHost(script)
    const base = {
      startedSinceActivation: 0,
      admissionClosedUntil: 60_000,
      answered: true as const
    }
    const idle = {
      ...base,
      liveSessions: 0,
      inProcessSessions: 0,
      daemonProtocolVersion: 61,
      daemonProtocolVersions: [61]
    }
    // One started in-process meanwhile, or one runs on a newer generation the candidate cannot reach.
    const cases: [OrcadTerminalCensus, string][] = [
      [
        { ...idle, liveSessions: 1, inProcessSessions: 1 },
        'orcad_update_ends_in_process_terminals'
      ],
      [
        { ...idle, liveSessions: 1, daemonProtocolVersion: 99, daemonProtocolVersions: [99] },
        'orcad_update_strands_live_terminals'
      ]
    ]
    for (const [after, code] of cases) {
      script.log = []
      const recounts = [{ ...idle, liveSessions: 1, inProcessSessions: 1 }, after]
      const result = await deployOrcad(
        options({
          census: idle,
          force: 'live-terminals',
          recountCensus: async () => recounts.shift() ?? after,
          endConfirmedTerminals: async ({ clears }) => {
            script.log.push(`end:${clears(idle)}`)
            return true
          }
        })
      )
      expect(result).toMatchObject({ outcome: 'installed-not-activated', code })
      expect(script.log).toEqual(['preflight', 'end:true'])
    }
  })

  it('withdraws after the final recount and journal without stopping, and reopens admission', async () => {
    const script: HostScript = {
      activationRecord: ACTIVE_OLD,
      readiness: { [NEW_VERSION]: readyLine({}) },
      log: []
    }
    scriptHost(script)
    const releaseIncumbentAdmission = vi.fn(async () => {})
    const onSwitching = vi.fn()
    expect(
      await deployOrcad(
        options({ releaseIncumbentAdmission, onSwitching, withdrawBeforeStop: () => 'cancelled' })
      )
    ).toMatchObject({ outcome: 'installed-not-activated', code: 'orcad_update_withdrawn' })
    expect(script.log).toEqual(['preflight'])
    // The journal landed, still `prepared`; the released lock removes it.
    const journal = vi
      .mocked(writeAtomicOrcadRemoteRecord)
      .mock.calls.filter(([, path]) => String(path).endsWith('transaction.json'))
    expect(journal.map(([, , raw]) => JSON.parse(String(raw)).phase)).toEqual(['prepared'])
    expect(releaseIncumbentAdmission).toHaveBeenCalledTimes(1)
    expect(onSwitching).not.toHaveBeenCalled()
  })
})
