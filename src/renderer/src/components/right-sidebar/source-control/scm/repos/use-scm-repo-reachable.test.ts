import type { AppState } from '@/store/types'
import { expect, it, vi } from 'vitest'
import { RuntimeHostStatusOwner } from '../../../../../../../shared/remote-runtime/host-status/runtime-host-status-owner'
import { runtimeEnvironmentStatusFromSnapshot } from '../../../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { SshConnectionState } from '../../../../../../../shared/remote-runtime/ssh/ssh-types'
import { isScmHostReady, isScmHostUnreachable } from './use-scm-repo-reachable'

vi.mock('@/store/index', () => ({ useAppStore: vi.fn() }))

function createHostState(): Pick<
  AppState,
  'runtimeStatusByEnvironmentId' | 'sshConnectionStates' | 'sshStateByEnvironment'
> {
  return {
    runtimeStatusByEnvironmentId: new Map(),
    sshConnectionStates: new Map(),
    sshStateByEnvironment: new Map()
  }
}

it.each(['desktop', 'web'] as const)(
  'allows the first %s handshake but holds the disconnect until ready',
  (client) => {
    const state = createHostState()
    const target = { kind: 'environment', environmentId: 'paired-host' } as const
    const response = {
      ok: true,
      id: 'status.get',
      _meta: { runtimeId: 'remote' },
      result: {
        runtimeId: 'remote',
        rendererGraphEpoch: 0,
        graphStatus: 'ready',
        authoritativeWindowId: null,
        liveTabCount: 0,
        liveLeafCount: 0
      }
    } as const
    const owner = new RuntimeHostStatusOwner({
      environmentId: target.environmentId,
      pairingRevision: 1,
      request: async () => response,
      verified: () => true,
      publish: (snapshot) => {
        state.runtimeStatusByEnvironmentId.set(
          target.environmentId,
          runtimeEnvironmentStatusFromSnapshot(snapshot)
        )
      }
    })
    const expectHost = (unreachable: boolean, ready: boolean): void => {
      expect(isScmHostUnreachable(state, target, null)).toBe(unreachable)
      expect(isScmHostReady(state, target, null)).toBe(ready)
    }
    const connect = (lastConnectedAt: number | null): void => {
      owner.connectionChanged(
        'connecting',
        client === 'web'
          ? undefined
          : {
              state: 'awaiting_ready',
              lastConnectedAt,
              reconnectAttempt: 0,
              pendingRequestCount: 0,
              subscriptionCount: 0,
              lastClose: null,
              lastError: null
            }
      )
    }

    // Desktop can have a status from a standalone probe before its shared handshake starts.
    if (client === 'desktop') {
      owner.acceptVerified(response)
    }
    connect(null)
    expectHost(false, false)
    owner.connectionChanged('ready')
    expectHost(false, true)
    owner.connectionChanged('disconnected')
    expectHost(true, false)
    // Web can lose transport again before its first status response.
    connect(10)
    expectHost(true, false)
    owner.connectionChanged('disconnected')
    expectHost(true, false)
    connect(10)
    expectHost(true, false)
    owner.connectionChanged('ready')
    expectHost(false, true)
    owner.dispose()
  }
)

const sshTargetId = 'ssh-host'
const sshState = { targetId: sshTargetId, error: null, reconnectAttempt: 0 }

it.each<[string, [Pick<SshConnectionState, 'status' | 'backgroundReconnect'>, boolean, boolean][]]>(
  [
    [
      'an automatic redial from a connected state',
      [
        [{ status: 'connected' }, false, true],
        [{ status: 'reconnecting' }, true, false],
        [{ status: 'connecting', backgroundReconnect: true }, true, false],
        [{ status: 'connected' }, false, true]
      ]
    ],
    [
      'an automatic redial in the first snapshot',
      [[{ status: 'connecting', backgroundReconnect: true }, true, false]]
    ],
    [
      'a manual connect after user disconnect',
      [
        [{ status: 'connected' }, false, true],
        [{ status: 'disconnected' }, true, false],
        [{ status: 'connecting' }, false, false]
      ]
    ]
  ]
)('applies the SSH snapshot during %s', (_scenario, snapshots) => {
  const state = createHostState()
  for (const [snapshot, unreachable, ready] of snapshots) {
    state.sshConnectionStates.set(sshTargetId, { ...sshState, ...snapshot })
    expect(isScmHostUnreachable(state, null, sshTargetId)).toBe(unreachable)
    expect(isScmHostReady(state, null, sshTargetId)).toBe(ready)
  }
})

it('does not keep an SSH host unreachable after its connection entry is deleted', () => {
  const state = createHostState()
  state.sshConnectionStates.set(sshTargetId, {
    ...sshState,
    status: 'connecting',
    backgroundReconnect: true
  })
  expect(isScmHostUnreachable(state, null, sshTargetId)).toBe(true)

  state.sshConnectionStates.delete(sshTargetId)
  expect(isScmHostUnreachable(state, null, sshTargetId)).toBe(false)
  expect(isScmHostReady(state, null, sshTargetId)).toBe(false)
})

it('uses the paired runtime’s SSH snapshot and never falls back to a local twin', () => {
  const state = createHostState()
  const target = { kind: 'environment', environmentId: 'hub' } as const
  state.runtimeStatusByEnvironmentId.set(
    'hub',
    runtimeEnvironmentStatusFromSnapshot({
      environmentId: 'hub',
      pairingRevision: 1,
      sequence: 1,
      checkedAt: 0,
      transport: 'ready',
      verification: 'verified',
      status: null
    })
  )
  state.sshConnectionStates.set(sshTargetId, { ...sshState, status: 'connected' })
  expect(isScmHostReady(state, target, sshTargetId)).toBe(false)

  const connectionStates = new Map<string, SshConnectionState>()
  state.sshStateByEnvironment.set('hub', {
    connectionStates,
    targetLabels: new Map(),
    targetGenerations: new Map(),
    removedTargetLabels: new Map(),
    targetsHydrated: true
  })
  connectionStates.set(sshTargetId, {
    ...sshState,
    status: 'connecting',
    backgroundReconnect: true
  })
  expect(isScmHostUnreachable(state, target, sshTargetId)).toBe(true)
  expect(isScmHostReady(state, target, sshTargetId)).toBe(false)
  expect(isScmHostUnreachable(state, null, sshTargetId)).toBe(false)

  state.sshConnectionStates.set(sshTargetId, { ...sshState, status: 'disconnected' })
  connectionStates.set(sshTargetId, { ...sshState, status: 'connected' })
  expect(isScmHostUnreachable(state, target, sshTargetId)).toBe(false)
  expect(isScmHostReady(state, target, sshTargetId)).toBe(true)
  connectionStates.delete(sshTargetId)
  expect(isScmHostUnreachable(state, target, sshTargetId)).toBe(false)
  expect(isScmHostReady(state, target, sshTargetId)).toBe(false)
})
