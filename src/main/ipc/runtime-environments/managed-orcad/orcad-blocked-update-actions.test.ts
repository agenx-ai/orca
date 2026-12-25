import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  OrcadManagedDeployResult,
  OrcadManagedRuntimeStatus
} from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import type { OrcadUpdateBlockingTerminals } from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import type { OrcadTerminalCensus } from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'
import type { ManagedOrcadUpdateHooks } from '../../../managed-server/lifecycle/orcad-runtime-maintenance'

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  update: vi.fn(),
  list: vi.fn(),
  end: vi.fn(),
  manual: vi.fn(() => false),
  migrating: vi.fn((): unknown => null)
}))

vi.mock('../../../../shared/remote-runtime/host-store/runtime-environment-store', () => ({
  resolveEnvironment: async () => ({ id: 'env-1' }),
  listEnvironments: async () => [{ id: 'env-1', orcadDeployment: {} }]
}))
vi.mock('../../../../shared/remote-runtime/host-catalog/runtime-environments', () => ({
  getOrcadSshDeployment: (environment: { orcadDeployment?: unknown }) =>
    environment.orcadDeployment,
  getRuntimeSshAccess: () => ({ sshTargetId: 'ssh-1' })
}))
vi.mock('../../../managed-server/lifecycle/orcad-managed-migration-status', () => ({
  findIncompleteManagedOrcadMigration: mocks.migrating
}))
vi.mock('../../../managed-server/lifecycle/orcad-runtime-status', () => ({
  getManagedOrcadRuntimeStatus: mocks.status
}))
vi.mock('./managed-orcad-actions', () => ({
  asExplicitServerAction: (_path: string, _selector: string, action: () => Promise<unknown>) =>
    action(),
  updateManagedOrcadFromHere: mocks.update
}))
vi.mock('./orcad-update-blocking-terminals', () => ({
  orcadHostCall: () => async () => null,
  readOrcadTerminalInventory: async () => ({ state: 'unsupported' }),
  listOrcadUpdateBlockingTerminals: mocks.list,
  endOrcadUpdateBlockingTerminals: mocks.end
}))
vi.mock('../../../ssh/connection/ssh-user-disconnect', () => ({
  isSshUserDisconnected: () => false
}))
vi.mock('../connectivity/runtime-environment-manual-disconnect', () => ({
  isRuntimeEnvironmentManuallyDisconnected: mocks.manual
}))

const { endTerminalsAndUpdateOrcad, orcadUpdateWhenIdleDeps } =
  await import('./orcad-blocked-update-actions')

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: with the update mocked, these actions read only the user data path
const options = { getUserDataPath: () => '/user-data' } as unknown as Parameters<
  typeof endTerminalsAndUpdateOrcad
>[0]

function statusOf(overrides: Partial<OrcadManagedRuntimeStatus> = {}): OrcadManagedRuntimeStatus {
  return {
    environmentId: 'env-1',
    sshTargetId: 'ssh-1',
    activeVersion: 'v1',
    previousVersion: null,
    activatedAt: null,
    rollbackAvailable: false,
    recovery: null,
    terminals: {
      liveSessions: 2,
      startedSinceActivation: 0,
      daemonProtocolVersion: 61,
      inProcessSessions: 1,
      answered: true
    },
    migration: null,
    deferredUpdate: null,
    availableUpdate: 'v2',
    ...overrides
  }
}

const blocking: OrcadUpdateBlockingTerminals = {
  terminals: [
    {
      handle: 'term_kept',
      ptyId: 'pty-a',
      cwd: null,
      foregroundProcess: null,
      fate: 'kept',
      runsIn: 'daemon',
      daemonProtocol: 61
    },
    {
      handle: 'term_ends',
      ptyId: 'pty-b',
      cwd: null,
      foregroundProcess: null,
      fate: 'ends',
      runsIn: 'in-process',
      daemonProtocol: null
    },
    {
      handle: 'term_new',
      ptyId: 'pty-c',
      cwd: null,
      foregroundProcess: null,
      fate: 'ends',
      runsIn: 'in-process',
      daemonProtocol: null
    }
  ],
  unlisted: 0,
  uncounted: false,
  idleProvable: true
}

/** The same host once `term_new` ended on its own. */
const withoutNew: OrcadUpdateBlockingTerminals = {
  ...blocking,
  terminals: blocking.terminals.filter((terminal) => terminal.handle !== 'term_new')
}

/** The census the server answered once admission closed: one daemon terminal, `inProcess` in orcad itself. */
const fencedCensus = (inProcess: number): OrcadTerminalCensus => ({
  liveSessions: 1 + inProcess,
  startedSinceActivation: 0,
  daemonProtocolVersion: 61,
  inProcessSessions: inProcess,
  answered: true
})

const deferred: OrcadManagedDeployResult = {
  outcome: 'deferred',
  candidateVersion: 'v2',
  code: 'orcad_update_daemon_protocol_unverifiable',
  reason: 'unverifiable'
}

const request = {
  selector: 'env-1',
  handles: ['term_kept', 'term_ends'],
  pastLiveTerminals: { incumbentVersion: 'v1' }
}

/** An update that reaches the fenced stop: it hands the hook the fenced count and clears only once no in-process terminal is left. */
function updateReachingStop(census: OrcadTerminalCensus, result: OrcadManagedDeployResult) {
  return async (
    _options: unknown,
    _selector: string,
    args: { hooks?: ManagedOrcadUpdateHooks }
  ): Promise<OrcadManagedDeployResult> => {
    await args.hooks?.endConfirmedTerminals?.({
      census,
      clears: (next) => next.inProcessSessions === 0,
      stillFenced: () => true
    })
    return result
  }
}

afterEach(() => {
  vi.resetAllMocks()
})

describe('endTerminalsAndUpdateOrcad', () => {
  it.each([
    ['version-changed', statusOf({ activeVersion: 'v1.5' })],
    ['no-update', statusOf({ availableUpdate: null })],
    [
      'migration',
      statusOf({
        migration: {
          migrationId: 'm',
          phase: 'destination-staged',
          startedAt: '2026-11-29T00:00:00Z'
        }
      })
    ],
    [
      'recovery',
      statusOf({
        recovery: {
          operation: 'activate',
          phase: 'candidate-ready',
          version: 'v2',
          startedAt: '2026-11-29T00:00:00Z'
        }
      })
    ]
  ])('ends nothing and updates nothing once the host is %s', async (reason, status) => {
    mocks.status.mockResolvedValue(status)
    await expect(endTerminalsAndUpdateOrcad(options, request)).resolves.toEqual({
      outcome: 'stale',
      reason
    })
    expect(mocks.end).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('ends nothing when the host cannot list its terminals again', async () => {
    mocks.status.mockResolvedValue(statusOf())
    mocks.list.mockRejectedValue(new Error('unreachable'))
    await expect(endTerminalsAndUpdateOrcad(options, request)).resolves.toEqual({
      outcome: 'stale',
      reason: 'list-failed'
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('ends only confirmed terminals that end, as relisted once admission closed', async () => {
    mocks.status.mockResolvedValue(statusOf())
    mocks.list.mockResolvedValueOnce(blocking).mockResolvedValueOnce(withoutNew)
    mocks.end.mockResolvedValue({ closed: 1, stillRunning: 0, unconfirmed: 1, notClosed: 0 })
    mocks.update.mockImplementation(updateReachingStop(fencedCensus(1), deferred))
    // Closed is not ended: the result keeps the one Orca could not confirm apart.
    await expect(endTerminalsAndUpdateOrcad(options, request)).resolves.toMatchObject({
      outcome: 'attempted',
      closed: 1,
      unconfirmed: 1
    })
    // The second list is read against the fenced count, not the one before the upload.
    expect(mocks.list).toHaveBeenLastCalledWith(expect.any(Function), fencedCensus(1))
    expect(mocks.end).toHaveBeenCalledWith(
      expect.any(Function),
      [expect.objectContaining({ handle: 'term_ends', ptyId: 'pty-b' })],
      undefined,
      expect.any(Function)
    )
  })

  it('ends none of the confirmed terminals while an unconfirmed one would still hold the update', async () => {
    mocks.status.mockResolvedValue(statusOf())
    mocks.list.mockResolvedValue(blocking)
    mocks.update.mockImplementation(updateReachingStop(fencedCensus(2), deferred))
    await expect(endTerminalsAndUpdateOrcad(options, request)).resolves.toMatchObject({
      outcome: 'attempted',
      closed: 0
    })
    expect(mocks.end).not.toHaveBeenCalled()
  })

  it('ends nothing when the host cannot list its terminals once admission closed', async () => {
    mocks.status.mockResolvedValue(statusOf())
    mocks.list.mockResolvedValueOnce(blocking).mockRejectedValueOnce(new Error('unreachable'))
    mocks.update.mockImplementation(updateReachingStop(fencedCensus(1), deferred))
    await expect(endTerminalsAndUpdateOrcad(options, request)).resolves.toMatchObject({
      outcome: 'attempted',
      closed: 0
    })
    expect(mocks.end).not.toHaveBeenCalled()
  })

  it('ends nothing when the update refuses before the switch', async () => {
    mocks.status.mockResolvedValue(statusOf())
    mocks.list.mockResolvedValue(blocking)
    mocks.update.mockResolvedValue(deferred)
    await expect(endTerminalsAndUpdateOrcad(options, request)).resolves.toMatchObject({
      outcome: 'attempted',
      update: deferred,
      closed: 0
    })
    expect(mocks.end).not.toHaveBeenCalled()
  })

  it('turns away a second confirmation for the same server while the first runs', async () => {
    mocks.status.mockResolvedValue(statusOf())
    mocks.list.mockResolvedValue(blocking)
    let finish: (result: OrcadManagedDeployResult) => void = () => {}
    mocks.update.mockReturnValue(
      new Promise<OrcadManagedDeployResult>((resolve) => {
        finish = resolve
      })
    )
    const first = endTerminalsAndUpdateOrcad(options, request)
    await vi.waitFor(() => expect(mocks.update).toHaveBeenCalled())
    await expect(endTerminalsAndUpdateOrcad(options, request)).resolves.toEqual({ outcome: 'busy' })
    finish(deferred)
    await expect(first).resolves.toMatchObject({ outcome: 'attempted' })
    expect(mocks.update).toHaveBeenCalledTimes(1)
  })
})

describe('orcadUpdateWhenIdleDeps', () => {
  it('counts as the update counts first, releasing finished automation shells', async () => {
    mocks.status.mockResolvedValue(statusOf())
    await orcadUpdateWhenIdleDeps(options).status('env-1')
    expect(mocks.status).toHaveBeenCalledWith('/user-data', 'env-1', undefined, {
      releaseFinishedAutomationTerminals: true
    })
  })

  it('withdraws right before the switch once cancelled, disconnected or migrating', async () => {
    const withdrawals: (string | null)[] = []
    mocks.update.mockImplementation(
      async (_options: unknown, _selector: string, args: { hooks?: ManagedOrcadUpdateHooks }) => {
        withdrawals.push(args.hooks?.withdrawBeforeStop?.() ?? null)
        return deferred
      }
    )
    const { update } = orcadUpdateWhenIdleDeps(options)
    await update('env-1', undefined, () => true)
    await update('env-1', undefined, () => false)
    mocks.manual.mockReturnValueOnce(true)
    await update('env-1', undefined, () => true)
    mocks.migrating.mockReturnValueOnce({ migrationId: 'm' })
    await update('env-1', undefined, () => true)
    expect(withdrawals.map((reason) => reason?.split(' ').slice(0, 3).join(' ') ?? null)).toEqual([
      null,
      'The automatic update',
      'The server was',
      'A migration into'
    ])
  })
})
