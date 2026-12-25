import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrcadManagedDeployResult } from '../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import {
  orcadChatSessionsForUpdate,
  type OrcadTerminalCensus
} from '../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'
import type { RuntimeRpcResponse } from '../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { RuntimeStatus } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY } from '../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { requestOrcadTerminalCensus } from './orcad-terminal-census-client'
import {
  armOrcadUpdateWhenIdle,
  disarmOrcadUpdateWhenIdle,
  idleOrcadUpdateRequest,
  isOrcadUpdateWhenIdleArmed,
  orcadUpdateWhenIdleFailure,
  resetOrcadUpdateWhenIdleForTests,
  type OrcadUpdateWhenIdleDeps
} from './orcad-managed-update-when-idle'

const sendRequest = vi.hoisted(() => vi.fn())
vi.mock('../../../shared/remote-runtime/requests/remote-runtime-request-socket', () => ({
  sendRemoteRuntimeRequestOnSocket: sendRequest
}))

const counted = (liveSessions: number): OrcadTerminalCensus => ({
  liveSessions,
  startedSinceActivation: 0,
  daemonProtocolVersion: 61,
  inProcessSessions: 0,
  chatSessions: 0,
  answered: true
})
const uncounted: OrcadTerminalCensus = {
  liveSessions: null,
  startedSinceActivation: null,
  daemonProtocolVersion: null,
  inProcessSessions: 0,
  chatSessions: 0,
  answered: true
}
const updated: OrcadManagedDeployResult = {
  outcome: 'updated',
  environment: {
    id: 'env-1',
    name: 'Build box',
    source: 'manual',
    createdAt: 1,
    updatedAt: 1,
    lastUsedAt: null,
    runtimeId: null,
    preferredEndpointId: 'default',
    endpoints: []
  },
  activeVersion: 'v2'
}
const stillRunning: OrcadManagedDeployResult = {
  outcome: 'deferred',
  candidateVersion: 'v2',
  code: 'orcad_update_terminals_running',
  reason: 'terminals'
}

const emptyInventory = { daemon: [], inProcess: [] }

function deps(
  censuses: OrcadTerminalCensus[],
  results: OrcadManagedDeployResult[] = [updated],
  overrides: Partial<OrcadUpdateWhenIdleDeps> = {}
) {
  const update = vi.fn<OrcadUpdateWhenIdleDeps['update']>(async () => results.shift() ?? updated)
  const status = vi.fn<OrcadUpdateWhenIdleDeps['status']>(async () => ({
    terminals: censuses.shift() ?? counted(0),
    activeVersion: 'v1',
    availableUpdate: 'v2',
    deferredUpdate: null,
    migration: null
  }))
  const value: OrcadUpdateWhenIdleDeps = {
    hold: async () => 'open',
    status,
    inventory: async () => null,
    update,
    intervalMs: 1_000,
    ...overrides
  }
  return { value, update, status }
}

describe('idleOrcadUpdateRequest', () => {
  it('updates plainly once a counted census reaches zero', () => {
    expect(idleOrcadUpdateRequest(counted(0), 'v1', null)).toEqual({})
    expect(idleOrcadUpdateRequest(counted(1), 'v1', emptyInventory)).toBeNull()
  })

  it('waits for both counts; an empty terminal inventory does not prove chats are idle', () => {
    expect(idleOrcadUpdateRequest({ ...counted(0), chatSessions: 1 }, 'v1', null)).toBeNull()
    expect(idleOrcadUpdateRequest({ ...counted(0), chatSessions: null }, 'v1', null)).toBeNull()
    expect(
      idleOrcadUpdateRequest(
        { ...uncounted, chatSessions: null, nativeChatsSupported: false },
        'v1',
        emptyInventory
      )
    ).toBeNull()
    const { chatSessions: _missing, ...older } = counted(0)
    expect(idleOrcadUpdateRequest({ ...older, nativeChatsSupported: false }, 'v1', null)).toEqual(
      {}
    )
    expect(
      idleOrcadUpdateRequest(
        { ...older, nativeChatsSupported: true, liveSessions: null },
        'v1',
        emptyInventory
      )
    ).toBeNull()
  })

  it('takes only an empty host inventory as proof an uncounted daemon is idle', () => {
    expect(idleOrcadUpdateRequest(uncounted, 'v1', emptyInventory)).toEqual({
      pastLiveTerminals: { incumbentVersion: 'v1', uncounted: true }
    })
    // An older host without the inventory: an empty terminal list proves nothing, so it waits.
    expect(idleOrcadUpdateRequest(uncounted, 'v1', null)).toBeNull()
    expect(idleOrcadUpdateRequest(uncounted, 'v1', { daemon: null, inProcess: [] })).toBeNull()
    expect(
      idleOrcadUpdateRequest(uncounted, 'v1', {
        daemon: [{ ptyId: 'p', cwd: null, foregroundProcess: null, protocolVersion: 61 }],
        inProcess: []
      })
    ).toBeNull()
    expect(
      idleOrcadUpdateRequest({ ...uncounted, inProcessSessions: 1 }, 'v1', emptyInventory)
    ).toBeNull()
    // Only the server's own zero shows no terminal runs in orcad itself.
    for (const inProcessSessions of [null, undefined]) {
      expect(
        idleOrcadUpdateRequest({ ...uncounted, inProcessSessions }, 'v1', emptyInventory)
      ).toBeNull()
    }
    expect(
      idleOrcadUpdateRequest({ ...uncounted, answered: undefined }, 'v1', emptyInventory)
    ).toBeNull()
  })
})

describe('requestOrcadTerminalCensus chat capability', () => {
  const { chatSessions: _baseChats, ...withoutChats } = counted(0)
  const status =
    (capabilities: string[], result: Partial<OrcadTerminalCensus>) =>
    async (
      _conn: unknown,
      _method: string,
      _params: unknown,
      _timeout: unknown,
      _envelope: unknown,
      validateStatus: (result: RuntimeRpcResponse<RuntimeStatus>) => void
    ) => {
      validateStatus({
        id: 'status',
        ok: true,
        _meta: { runtimeId: 'host' },
        result: {
          runtimeId: 'host',
          rendererGraphEpoch: 0,
          graphStatus: 'ready',
          authoritativeWindowId: null,
          liveTabCount: 0,
          liveLeafCount: 0,
          capabilities
        }
      })
      return { ok: true, result: { ...withoutChats, ...result } }
    }
  const connection = {
    endpoint: 'ws://127.0.0.1:6768',
    hostPublicKeyB64: 'unused',
    credential: { kind: 'token' as const, deviceToken: 'unused' }
  }

  it('reads the native chat capability and keeps an explicit null count unknown', async () => {
    sendRequest.mockImplementationOnce(
      status(['orcad.terminal-census.v1', STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY], {
        chatSessions: null
      })
    )
    const census = await requestOrcadTerminalCensus(connection, 0)
    expect(census).toMatchObject({
      chatSessions: null,
      nativeChatsSupported: true,
      answered: true
    })
    expect(orcadChatSessionsForUpdate(census)).toBeNull()
  })

  it('treats an omitted count as zero only when native chats are unsupported', async () => {
    const { chatSessions: _missing, ...withoutChatCount } = counted(0)
    sendRequest.mockImplementationOnce(status(['orcad.terminal-census.v1'], withoutChatCount))
    const census = await requestOrcadTerminalCensus(connection, 0)
    expect(census).toMatchObject({ nativeChatsSupported: false, answered: true })
    expect(census.chatSessions).toBeUndefined()
    expect(orcadChatSessionsForUpdate(census)).toBe(0)
  })
})

describe('armOrcadUpdateWhenIdle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    resetOrcadUpdateWhenIdleForTests()
    vi.useRealTimers()
  })

  it('waits while terminals run, then updates once and disarms', async () => {
    const { value, update } = deps([counted(2), counted(0)])
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).toHaveBeenCalledWith('env-1', undefined, expect.any(Function))
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('uses empty inventory when a legacy host without native chats cannot count terminals', async () => {
    sendRequest.mockImplementationOnce(
      async (
        _conn,
        _method,
        _params,
        _timeout,
        _envelope,
        validateStatus: (result: RuntimeRpcResponse<RuntimeStatus>) => void
      ) => {
        validateStatus({
          id: 'status',
          ok: true,
          _meta: { runtimeId: 'host' },
          result: {
            runtimeId: 'host',
            rendererGraphEpoch: 0,
            graphStatus: 'ready',
            authoritativeWindowId: null,
            liveTabCount: 0,
            liveLeafCount: 0,
            capabilities: ['orcad.terminal-census.v1', 'orcad.terminal-inventory.v1']
          }
        })
        const { chatSessions: _missing, ...older } = uncounted
        return { ok: true, result: older }
      }
    )
    const census = await requestOrcadTerminalCensus(
      {
        endpoint: 'ws://127.0.0.1:6768',
        hostPublicKeyB64: 'unused',
        credential: { kind: 'token', deviceToken: 'unused' }
      },
      0
    )
    let inventory = {
      ...emptyInventory,
      daemon: [{ ptyId: 'p', cwd: null, foregroundProcess: null, protocolVersion: 61 }]
    }
    const { value } = deps([census, census], [updated], { inventory: async () => inventory })
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(true)
    inventory = emptyInventory
    await vi.advanceTimersByTimeAsync(1_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
    expect(orcadUpdateWhenIdleFailure('env-1')).toBeNull()
  })

  it('keeps waiting when terminals started again before the update', async () => {
    const { value, update } = deps([counted(0), counted(0)], [stillRunning, updated])
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).toHaveBeenCalledTimes(2)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
  })

  it('keeps waiting when a chat starts after the idle check, then disarms when the update lands', async () => {
    const { value } = deps(
      [counted(0), { ...counted(0), chatSessions: 1 }, counted(0)],
      [{ ...stillRunning, code: 'orcad_update_chats_running' }, updated]
    )
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
    expect(orcadUpdateWhenIdleFailure('env-1')).toBeNull()
  })

  it('keeps polling and retries after the chat count disappears following an idle check', async () => {
    const { chatSessions: _baseChats, ...withoutChats } = counted(0)
    const lostCount: OrcadTerminalCensus = { ...withoutChats, nativeChatsSupported: true }
    const { value, update } = deps(
      [counted(0), lostCount, counted(0)],
      [{ ...stillRunning, code: 'orcad_update_chats_uncounted' }, updated]
    )
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).toHaveBeenCalledTimes(1)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).toHaveBeenCalledTimes(1)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).toHaveBeenCalledTimes(2)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
    expect(orcadUpdateWhenIdleFailure('env-1')).toBeNull()
  })

  it('keeps waiting while another update or recovery holds the host fence', async () => {
    const busy: OrcadManagedDeployResult = {
      outcome: 'deferred',
      candidateVersion: 'v2',
      code: 'orcad_activation_fence_busy',
      reason: 'busy'
    }
    const { value, update } = deps([counted(0), counted(0)], [busy, updated])
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).toHaveBeenCalledTimes(2)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
  })

  it('ends the wait and reports a failed update, but keeps waiting through a failed read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { value, status, update } = deps([counted(0), counted(0)])
    status.mockRejectedValueOnce(new Error('host unreachable'))
    update.mockRejectedValueOnce(new Error('upload failed'))
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(true)
    expect(update).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).toHaveBeenCalledTimes(1)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
    expect(orcadUpdateWhenIdleFailure('env-1')).toBe('upload failed')
    // Arming again, or an update landing, clears the report.
    armOrcadUpdateWhenIdle('env-1', value)
    expect(orcadUpdateWhenIdleFailure('env-1')).toBeNull()
  })

  it('keeps waiting without updating while a migration into the server runs', async () => {
    const { value, status, update } = deps([counted(0)])
    status.mockResolvedValueOnce({
      terminals: counted(0),
      activeVersion: 'v1',
      availableUpdate: 'v2',
      deferredUpdate: null,
      migration: {
        migrationId: 'm',
        phase: 'destination-staged',
        startedAt: '2026-11-29T00:00:00Z'
      }
    })
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).not.toHaveBeenCalled()
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('postpones, without a failure, an update the user disconnected or a migration withdrew', async () => {
    const withdrawn: OrcadManagedDeployResult = {
      outcome: 'deferred',
      candidateVersion: 'v2',
      code: 'orcad_update_withdrawn',
      reason: 'disconnected'
    }
    const hold = vi.fn<OrcadUpdateWhenIdleDeps['hold']>(async () => 'open')
    const { value, update } = deps([counted(0), counted(0), counted(0)], [withdrawn], { hold })
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(true)
    // An update that fails once the user disconnected mid-way is postponed too.
    update.mockImplementationOnce(async () => {
      hold.mockResolvedValue('held')
      throw new Error('connection closed')
    })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).toHaveBeenCalledTimes(2)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(true)
    expect(orcadUpdateWhenIdleFailure('env-1')).toBeNull()
  })

  it('reports why a deferral terminals do not cause ended the wait', async () => {
    const { value } = deps(
      [counted(0)],
      [
        {
          outcome: 'deferred',
          candidateVersion: 'v2',
          code: 'orcad_activation_policy_refused',
          reason: 'A newer Orca runs this host.'
        }
      ]
    )
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
    expect(orcadUpdateWhenIdleFailure('env-1')).toBe('A newer Orca runs this host.')
  })

  it('clears a recorded failure once a later update succeeds', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { value, update } = deps([counted(0), counted(0)])
    update.mockRejectedValueOnce(new Error('upload failed'))
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(orcadUpdateWhenIdleFailure('env-1')).toBe('upload failed')
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)

    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(update).toHaveBeenCalledTimes(2)
    expect(orcadUpdateWhenIdleFailure('env-1')).toBeNull()
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
  })

  it('stops for a deferral terminals do not cause', async () => {
    const { value } = deps(
      [counted(0)],
      [
        {
          outcome: 'deferred',
          candidateVersion: 'v2',
          code: 'orcad_activation_policy_refused',
          reason: ''
        }
      ]
    )
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
  })

  it('never dials a host the user disconnected, and stops once the server is removed', async () => {
    const hold = vi.fn<OrcadUpdateWhenIdleDeps['hold']>(async () => 'held')
    const { value, status, update } = deps([counted(0)], [updated], { hold })
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(status).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(true)
    hold.mockResolvedValue('gone')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
  })

  it('stops once no update is left to install', async () => {
    const { value, status, update } = deps([counted(2)])
    status.mockResolvedValue({
      terminals: counted(2),
      activeVersion: 'v2',
      availableUpdate: null,
      deferredUpdate: null,
      migration: null
    })
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(isOrcadUpdateWhenIdleArmed('env-1')).toBe(false)
    expect(update).not.toHaveBeenCalled()
  })

  it('withdraws an update already under way once cancelled', async () => {
    const seen: { current: (() => boolean) | null } = { current: null }
    const { value } = deps([counted(0)], [], {
      update: async (_id, _past, isCurrent) => {
        seen.current = isCurrent
        disarmOrcadUpdateWhenIdle('env-1')
        return updated
      }
    })
    armOrcadUpdateWhenIdle('env-1', value)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(seen.current?.()).toBe(false)
  })

  it('never updates once cancelled', async () => {
    const { value, update } = deps([counted(0)])
    armOrcadUpdateWhenIdle('env-1', value)
    disarmOrcadUpdateWhenIdle('env-1')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(update).not.toHaveBeenCalled()
  })
})
