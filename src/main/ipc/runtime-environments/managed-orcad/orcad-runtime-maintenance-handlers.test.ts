import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import { NODE_RUNTIME_PIN } from '../../../../shared/node-runtime/node-runtime-pin'
import type { KnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { OrcadTerminalCensus } from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'
import {
  emptyOrcadActivationRecord,
  withActivatedVersion
} from '../../../managed-server/activation/orcad-activation-record'
import { serializeOrcadActivationTransaction } from '../../../managed-server/activation/orcad-activation-transaction'
import {
  createOrcadActivationTransaction,
  withOrcadActivationCandidateReady,
  withOrcadActivationSnapshot
} from '../../../managed-server/activation/orcad-activation-transaction-transitions'
import { getManagedOrcadRuntimeStatus } from '../../../managed-server/lifecycle/orcad-runtime-status'
import { readOrcadActivationRecord } from '../../../managed-server/activation/orcad-activation-record-store'
import {
  BUILD_HASH,
  FakeOrcadHost,
  NEW,
  OLD,
  isReadinessRead
} from '../../../managed-server/activation/orcad-activation-host-test-harness'
import type { OrcadHostTransport } from '../../../managed-server/install/orcad-host-transport'
import { autoUpdateManagedOrcadEnvironment } from '../../../managed-server/lifecycle/orcad-managed-auto-update'
import {
  armOrcadUpdateWhenIdle,
  isOrcadUpdateWhenIdleArmed,
  orcadUpdateWhenIdleFailure,
  resetOrcadUpdateWhenIdleForTests
} from '../../../managed-server/lifecycle/orcad-managed-update-when-idle'
import { orcadUpdateWhenIdleDeps } from './orcad-blocked-update-actions'
import { getRemoteHostPlatform } from '../../../ssh/remote-host/ssh-remote-platform'
import type { IpcHandleListener } from '../../lazy-ipc-handle-group'
import { registerOrcadRuntimeMaintenanceHandlers } from './orcad-runtime-maintenance-handlers'

vi.mock('electron', () => ({ ipcMain: {} }))
vi.mock('../../../../shared/app-lifecycle/app-environment', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getAppEnvironment: () => ({ getPath: () => profilePath, getVersion: () => '0.2.0' })
}))
vi.mock(
  '../../../../shared/remote-runtime/host-store/runtime-environment-store',
  async (original) => ({
    ...(await original<Record<string, unknown>>()),
    resolveEnvironment: async () => environment,
    listEnvironments: async () => [environment]
  })
)
vi.mock('../../../orcad/artifact-slots/orcad-artifact-materializer', () => ({
  materializeOrcadArtifact: async () => profilePath
}))
vi.mock('../../../managed-server/lifecycle/orcad-managed-runtime-context', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  resolveLinkedOrcadContext: async () => ({
    ...slot,
    connection: slot.conn,
    activationRecord: await readOrcadActivationRecord(slot),
    serverTarget: 'linux-x64-glibc',
    target
  })
}))
let censusOverride: (() => Promise<OrcadTerminalCensus>) | null = null
vi.mock('../../../managed-server/lifecycle/orcad-terminal-census-client', () => ({
  collectManagedTerminalCensus: async () =>
    censusOverride ? censusOverride() : Promise.resolve(census)
}))
vi.mock('../../../managed-server/lifecycle/orcad-managed-tunnel', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  rebuildOrcadManagedTunnel: async () => {}
}))
vi.mock('../../../managed-server/lifecycle/orcad-maintenance-pairing-refresh', () => ({
  refreshMaintainedOrcadPairing: async () => environment
}))
vi.mock('../../../managed-server/install/orcad-remote-install', () => ({
  installOrcadBundle: async () => 'reused'
}))
vi.mock('../../../managed-server/install/orcad-local-build-hash', () => ({
  computeLocalOrcadBuildHash: () => BUILD_HASH
}))
vi.mock('../../../managed-server/install/remote-install-lock', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  acquireInstallLock: async (
    _conn: unknown,
    _dir: string,
    _platform: unknown,
    options: Parameters<FakeOrcadHost['acquireFence']>[0]
  ) => {
    remote.acquireFence(options)
  }
}))
vi.mock('../../../ssh/remote-exec/remote-exec-command', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  execCommand: async (_conn: unknown, command: string) => {
    if (command.includes('--orcad-profile-state-preflight')) {
      return JSON.stringify({
        type: 'orca_profile_state_ready',
        nonce: /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/.exec(command)?.[0],
        runtime: 'node',
        runtimeVersion: NODE_RUNTIME_PIN.version,
        sqliteVersion: '3.51.0',
        artifactVersion: candidate,
        revision: 1
      })
    }
    const recordWrite = /printf %s '([\s\S]+)' > '[^']+' && mv -f '[^']+' '([^']+)'$/u.exec(command)
    if (recordWrite?.[1] && recordWrite[2]) {
      remote.write(recordWrite[2], recordWrite[1])
      return ''
    }
    const result = remote.exec(command)
    return modernReadinessFence && isReadinessRead(command.replace(/^.*?\}; /u, '')) && result
      ? result.replace('"stopRequests":1', '"stopRequests":1,"fencedManagedStop":true')
      : result
  }
}))

const incumbent = '0.1.0+aa0100000000'
const candidate = '0.2.0+bb0100000000'
const target = {
  id: 'ssh-maintenance',
  label: 'Managed SSH fixture',
  host: 'test-host',
  port: 22,
  username: 'u'
}
const environment = {
  id: 'maintenance-env',
  name: target.label,
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: null,
  runtimeId: 'maintenance-runtime',
  endpoints: [],
  preferredEndpointId: 'fixture-ws',
  connectionDependency: 'ssh-tunnel',
  orcadDeployment: {
    sshTargetId: target.id,
    sshTargetGeneration: 1,
    localPort: 7777,
    remotePort: 7777
  }
} satisfies KnownRuntimeEnvironment
const slot = {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake exec handles SSH commands and the candidate slot is already installed.
  conn: {} as OrcadHostTransport,
  host: getRemoteHostPlatform('linux-x64'),
  remoteHome: '/home/u',
  userDataDir: '/home/u/.orca'
}
let profilePath: string
let remote: FakeOrcadHost
let census: OrcadTerminalCensus
let modernReadinessFence = false
const handlers = new Map<string, IpcHandleListener>()
const selector = { selector: environment.id }

beforeEach(() => {
  censusOverride = null
  modernReadinessFence = false
  profilePath = mkdtempSync(join(tmpdir(), 'orcad-maintenance-'))
  writeFileSync(join(profilePath, '.version'), candidate)
  remote = new FakeOrcadHost()
  remote.record = JSON.stringify(
    withActivatedVersion(emptyOrcadActivationRecord(), incumbent, null, new Date(0))
  )
  remote.alive.add(incumbent)
  remote.pidFiles.add(incumbent)
  census = {
    liveSessions: 1,
    startedSinceActivation: 1,
    inProcessSessions: 0,
    daemonProtocolVersion: 3,
    answered: true,
    nativeChatsSupported: true,
    chatSessions: 2
  }
  registerOrcadRuntimeMaintenanceHandlers(actionOptions(), {
    handle: (channel, handler) => handlers.set(channel, handler)
  })
})

function actionOptions() {
  return {
    getUserDataPath: () => profilePath,
    getActiveEnvironmentId: () => null,
    invalidateTransport: () => {},
    clearHostServerNotes: () => {},
    clearHostServerStatus: () => {},
    store: {
      getRemoteLayoutSnapshotWorkspace: () => undefined,
      setRemoteLayoutSnapshotWorkspace: () => {},
      setRemoteLayoutSnapshot: () => {},
      setHostRepoCatalogSnapshot: () => {},
      removeWorkspaceSessionHost: () => {}
    }
  }
}

afterEach(() => {
  resetOrcadUpdateWhenIdleForTests()
  modernReadinessFence = false
  handlers.clear()
  rmSync(profilePath, { recursive: true, force: true })
})

function invoke(channel: string, args: unknown): unknown {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers do not read the invoke event.
  return handlers.get(`runtimeEnvironments:${channel}`)!({} as IpcMainInvokeEvent, args)
}

it('defers manual and connect updates for in-process terminals before running chats', async () => {
  census = { ...census, liveSessions: 2, inProcessSessions: 1 }
  const deferred = { outcome: 'deferred', code: 'orcad_update_ends_in_process_terminals' }
  await expect(invoke('updateOrcad', selector)).resolves.toMatchObject(deferred)
  await expect(
    autoUpdateManagedOrcadEnvironment(profilePath, {
      environmentId: environment.id,
      appVersion: '0.2.0',
      failedBefore: () => false,
      onUpdating: () => {}
    })
  ).resolves.toMatchObject(deferred)
  expect(remote.activeVersion()).toBe(incumbent)
  expect([...remote.alive]).toEqual([incumbent])
})

it.each([
  { chatSessions: 2, code: 'orcad_update_chats_running' },
  { chatSessions: null, code: 'orcad_update_chats_uncounted' }
])(
  'switches the managed host past $code only with literal true over IPC',
  async ({ chatSessions, code }) => {
    census = { ...census, chatSessions }
    await expect(invoke('updateOrcad', selector)).resolves.toMatchObject({
      outcome: 'deferred',
      code
    })

    const confirm = (pastLiveTerminals: { incumbentVersion: string; interruptChats?: unknown }) =>
      invoke('endTerminalsAndUpdateOrcad', { ...selector, handles: [], pastLiveTerminals })
    for (const pastLiveTerminals of [
      { incumbentVersion: incumbent },
      { incumbentVersion: incumbent, interruptChats: false },
      { incumbentVersion: incumbent, interruptChats: 'true' },
      { incumbentVersion: incumbent, interruptChats: 1 }
    ]) {
      await expect(confirm(pastLiveTerminals)).resolves.toMatchObject({
        outcome: 'attempted',
        update: { outcome: 'deferred', code },
        closed: 0
      })
      expect(remote.activeVersion()).toBe(incumbent)
      expect([...remote.alive]).toEqual([incumbent])
    }

    await expect(
      confirm({ incumbentVersion: incumbent, interruptChats: true })
    ).resolves.toMatchObject({
      outcome: 'attempted',
      update: { outcome: 'updated', activeVersion: candidate },
      closed: 0
    })
    expect(remote.activeVersion()).toBe(candidate)
    expect([...remote.alive]).toEqual([candidate])
  }
)

it('recounts terminals and chats together from Update when idle before the switch', async () => {
  remote.record = JSON.stringify(
    withActivatedVersion(emptyOrcadActivationRecord(), incumbent, null, new Date(0), '0.1.0')
  )
  const idle: OrcadTerminalCensus = {
    liveSessions: 0,
    startedSinceActivation: 0,
    inProcessSessions: 0,
    chatSessions: 0,
    daemonProtocolVersion: null,
    answered: true,
    nativeChatsSupported: true
  }
  const terminalStarted: OrcadTerminalCensus = {
    ...idle,
    liveSessions: 1,
    startedSinceActivation: 1,
    daemonProtocolVersion: 74,
    daemonProtocolVersions: [74]
  }
  const chatStarted: OrcadTerminalCensus = { ...idle, chatSessions: 1 }
  const counts = [idle, idle, terminalStarted, idle, idle, chatStarted, idle, idle, idle]
  let polls = 0
  censusOverride = async () => {
    polls += 1
    return counts.shift() ?? idle
  }
  armOrcadUpdateWhenIdle(environment.id, {
    ...orcadUpdateWhenIdleDeps(actionOptions()),
    intervalMs: 1
  })
  await vi.waitFor(() => expect(remote.activeVersion()).toBe(candidate), { timeout: 10_000 })
  expect(polls).toBeGreaterThanOrEqual(9)
  expect([...remote.alive]).toEqual([candidate])
})

it.each([false, true])(
  'rolls back through the managed entry past a modern host fence and clears a recorded wait failure (armed before: %s)',
  async (armedBefore) => {
    modernReadinessFence = true
    remote = FakeOrcadHost.activatedNew()
    const idle: OrcadTerminalCensus = {
      liveSessions: 0,
      startedSinceActivation: 0,
      inProcessSessions: 0,
      chatSessions: 0,
      daemonProtocolVersion: 3,
      answered: true
    }
    if (armedBefore) {
      armOrcadUpdateWhenIdle(environment.id, {
        ...orcadUpdateWhenIdleDeps(actionOptions()),
        intervalMs: 60_000
      })
      expect(isOrcadUpdateWhenIdleArmed(environment.id)).toBe(true)
      censusOverride = async () => idle
    } else {
      armOrcadUpdateWhenIdle(environment.id, {
        hold: async () => 'open',
        status: async () => ({
          terminals: idle,
          activeVersion: NEW,
          availableUpdate: candidate,
          deferredUpdate: null,
          migration: null
        }),
        inventory: async () => null,
        update: async () => {
          throw new Error('upload failed')
        },
        intervalMs: 1
      })
      await vi.waitFor(() =>
        expect(orcadUpdateWhenIdleFailure(environment.id)).toBe('upload failed')
      )
    }
    const recounted = { ...idle, admissionClosedUntil: 62_000 }
    const counts = [idle, recounted]
    censusOverride = async () => counts.shift() ?? recounted

    await expect(invoke('rollbackOrcad', selector)).resolves.toMatchObject({
      outcome: 'rolled-back',
      activeVersion: OLD
    })
    expect(remote.activeVersion()).toBe(OLD)
    expect([...remote.alive]).toEqual([OLD])
    expect(isOrcadUpdateWhenIdleArmed(environment.id)).toBe(false)
    expect(orcadUpdateWhenIdleFailure(environment.id)).toBeNull()
  }
)

it('refuses a managed rollback while chats run without stopping the modern host', async () => {
  modernReadinessFence = true
  remote = FakeOrcadHost.activatedNew()
  const before = remote.data
  census = { ...census, liveSessions: 0, inProcessSessions: 0, chatSessions: 2 }
  await expect(invoke('rollbackOrcad', selector)).resolves.toMatchObject({
    outcome: 'refused',
    code: 'orcad_rollback_chats_running'
  })
  expect(remote.activeVersion()).toBe(NEW)
  expect(remote.data).toBe(before)
  expect([...remote.alive]).toEqual([NEW])
})

it('recovers an interrupted activation through the recover entry and clears pending and failure', async () => {
  const recordBefore = withActivatedVersion(
    emptyOrcadActivationRecord(),
    incumbent,
    null,
    new Date(0)
  )
  const recordAfter = withActivatedVersion(recordBefore, candidate, null, new Date(1000))
  const started = createOrcadActivationTransaction({
    transactionId: '11111111-1111-4111-8111-111111111111',
    candidateVersion: candidate,
    appVersion: '0.2.0',
    recordBefore,
    snapshotDirName: 'pre-0.2.0+bb0100000000-1000',
    now: new Date(1000)
  })
  const journal = withOrcadActivationCandidateReady(
    withOrcadActivationSnapshot(started, 'empty', new Date(1500)),
    recordAfter,
    new Date(2000)
  )
  remote.record = JSON.stringify(recordBefore)
  remote.journal = serializeOrcadActivationTransaction(journal)
  remote.fence = true
  remote.fenceFresh = false
  remote.alive.clear()
  remote.pidFiles.clear()
  // The candidate was healthy when the previous run wrote its ready phase.
  remote.alive.add(candidate)
  remote.pidFiles.add(candidate)
  const idle: OrcadTerminalCensus = {
    liveSessions: 0,
    startedSinceActivation: 0,
    inProcessSessions: 0,
    chatSessions: 0,
    daemonProtocolVersion: 3,
    answered: true
  }
  censusOverride = async () => idle
  armOrcadUpdateWhenIdle(environment.id, {
    hold: async () => 'open',
    status: async () => ({
      terminals: idle,
      activeVersion: incumbent,
      availableUpdate: candidate,
      deferredUpdate: null,
      migration: null
    }),
    inventory: async () => null,
    update: async () => {
      throw new Error('upload failed')
    },
    intervalMs: 1
  })
  await vi.waitFor(() => expect(orcadUpdateWhenIdleFailure(environment.id)).toBe('upload failed'))

  const pending = await getManagedOrcadRuntimeStatus(profilePath, environment.id)
  expect(pending.recovery).toMatchObject({
    operation: 'activate',
    phase: 'candidate-ready',
    version: candidate
  })
  expect(pending.updateWhenIdleFailure).toBe('upload failed')

  await expect(invoke('recoverOrcad', selector)).resolves.toMatchObject({
    outcome: 'recovered',
    resolution: 'committed',
    activeVersion: candidate
  })
  expect(remote.activeVersion()).toBe(candidate)
  expect(remote.journal).toBeNull()
  expect(remote.fence).toBe(false)
  expect(isOrcadUpdateWhenIdleArmed(environment.id)).toBe(false)
  expect(orcadUpdateWhenIdleFailure(environment.id)).toBeNull()
  const settled = await getManagedOrcadRuntimeStatus(profilePath, environment.id)
  expect(settled.recovery).toBeNull()
  expect(settled.updateWhenIdleFailure).toBeUndefined()
})
