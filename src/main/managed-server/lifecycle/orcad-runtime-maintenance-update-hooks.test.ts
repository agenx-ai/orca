import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OrcadRemoteContext } from '../install/orcad-remote-context'

const mocks = vi.hoisted(() => ({
  deployOrcad: vi.fn(),
  countFirst: vi.fn(),
  recordDeferral: vi.fn()
}))

vi.mock('../install/orcad-remote-deploy', () => ({ deployOrcad: mocks.deployOrcad }))
vi.mock('../../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ getVersion: () => '1.0.0' })
}))
vi.mock('../../../shared/remote-runtime/host-catalog/runtime-environments', () => ({
  redactRuntimeEnvironment: (environment: unknown) => environment
}))
vi.mock('../../orcad/artifact-slots/orcad-artifact-materializer', () => ({
  materializeOrcadArtifact: vi.fn()
}))
vi.mock('./orcad-already-active-wake', () => ({ wakeAlreadyActiveOrcad: async () => false }))
vi.mock('./orcad-managed-update-deferrals', () => ({
  clearManagedOrcadUpdateDeferral: vi.fn(),
  recordManagedOrcadUpdateDeferral: mocks.recordDeferral
}))
vi.mock('./orcad-managed-runtime-context', () => ({
  isForceableOrcadDeferral: () => false,
  managedOrcadSlot: () => ({}),
  probeManagedOrcadReadiness: async () => ({ ready: true }),
  resolveLinkedOrcadContext: vi.fn()
}))
vi.mock('./orcad-managed-version-gc', () => ({
  pruneManagedOrcadVersions: vi.fn(),
  pruneSupersededOrcadCandidates: vi.fn()
}))
vi.mock('./orcad-managed-update-failure-memory', () => ({
  clearOrcadUpdateFailedThisLaunch: vi.fn()
}))
vi.mock('./orcad-terminal-census-client', () => ({ collectManagedTerminalCensus: vi.fn() }))
vi.mock('../activation/orcad-fenced-stop', () => ({
  updateTerminalCounts: () => ({ countFirst: mocks.countFirst })
}))
vi.mock('./orcad-maintenance-pairing-refresh', () => ({
  refreshMaintainedOrcadPairing: async () => ({ id: 'env-1' })
}))
vi.mock('./orcad-managed-lifecycle', () => ({
  withManagedOrcadLifecycle: vi.fn(),
  followLaunchedServerPort: vi.fn()
}))

import { runManagedOrcadUpdate } from './orcad-runtime-maintenance'
import { waitForManagedUpdateSpawnFence } from './orcad-managed-update-spawn-fence'
import {
  armOrcadUpdateWhenIdle,
  isOrcadUpdateWhenIdleArmed,
  orcadUpdateWhenIdleFailure,
  resetOrcadUpdateWhenIdleForTests
} from './orcad-managed-update-when-idle'

const idle = { liveSessions: 0, startedSinceActivation: 0, daemonProtocolVersion: 7 }

function runUpdate(hooks: Parameters<typeof runManagedOrcadUpdate>[3] = {}) {
  const managed = { environment: { id: 'env-1' }, deployment: { remotePort: 1 } }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: runManagedOrcadUpdate reads only these fields once its collaborators are mocked.
  const context = {
    activationRecord: { active: 'v2' },
    serverTarget: {},
    target: { id: 't1', label: 'Host', host: 'build-box.example.com', port: 22, username: 'u' }
  } as unknown as OrcadRemoteContext
  return runManagedOrcadUpdate(
    '/tmp/user-data',
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only environment.id and deployment.remotePort are read.
    managed as unknown as Parameters<typeof runManagedOrcadUpdate>[1],
    context,
    { localOrcadDir: '/tmp/orcad', ...hooks }
  )
}

describe('runManagedOrcadUpdate around the update itself', () => {
  afterEach(() => {
    resetOrcadUpdateWhenIdleForTests()
    vi.clearAllMocks()
  })

  it('fences terminal starts from here only from the switch until the update returns', async () => {
    mocks.countFirst.mockResolvedValue(idle)
    // A zero budget answers at once: false while the fence holds.
    const fenced = async (): Promise<boolean> =>
      !(await waitForManagedUpdateSpawnFence('env-1', 'terminal.recoverPane', 2_000))
    const seen: boolean[] = []
    mocks.deployOrcad.mockImplementationOnce(async (options: { onSwitching: () => void }) => {
      seen.push(await fenced())
      options.onSwitching()
      seen.push(await fenced())
      return { outcome: 'installed-and-activated', fullVersion: 'v3' }
    })
    await expect(runUpdate()).resolves.toMatchObject({ outcome: 'updated' })
    expect(seen).toEqual([false, true])
    expect(await fenced()).toBe(false)
  })

  it('plans on the census the caller gives and records no deferral for a withdrawn update', async () => {
    mocks.countFirst.mockResolvedValue({ ...idle, liveSessions: 1, inProcessSessions: 1 })
    mocks.deployOrcad.mockResolvedValueOnce({
      outcome: 'installed-not-activated',
      fullVersion: 'v3',
      code: 'orcad_update_withdrawn',
      reason: 'cancelled'
    })
    await expect(
      runUpdate({ planCensus: (census) => ({ ...census, liveSessions: 0, inProcessSessions: 0 }) })
    ).resolves.toMatchObject({ outcome: 'deferred', incumbentVersion: 'v2' })
    expect(mocks.deployOrcad.mock.calls[0]?.[0]).toMatchObject({
      census: { liveSessions: 0, inProcessSessions: 0 }
    })
    expect(mocks.recordDeferral).not.toHaveBeenCalled()
  })

  it('clears a wait failure once a later update succeeds', async () => {
    armOrcadUpdateWhenIdle('env-1', {
      hold: async () => 'open',
      status: async () => ({
        terminals: { ...idle, chatSessions: 0 },
        activeVersion: 'v2',
        availableUpdate: 'v3',
        deferredUpdate: null,
        migration: null
      }),
      inventory: vi.fn(),
      update: async () => {
        throw new Error('upload failed')
      },
      intervalMs: 1
    })
    await vi.waitFor(() => expect(orcadUpdateWhenIdleFailure('env-1')).toBe('upload failed'))
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)

    mocks.countFirst.mockResolvedValue(idle)
    mocks.deployOrcad.mockResolvedValueOnce({
      outcome: 'installed-and-activated',
      fullVersion: 'v3'
    })
    await runUpdate()
    expect(orcadUpdateWhenIdleFailure('env-1')).toBeNull()
  })

  it('ends a waiting update-when-idle once an update lands', async () => {
    mocks.countFirst.mockResolvedValue(idle)
    armOrcadUpdateWhenIdle('env-1', {
      hold: async () => 'held',
      status: vi.fn(),
      inventory: vi.fn(),
      update: vi.fn()
    })
    mocks.deployOrcad.mockResolvedValueOnce({
      outcome: 'installed-and-activated',
      fullVersion: 'v3'
    })
    await runUpdate()
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
  })
})
