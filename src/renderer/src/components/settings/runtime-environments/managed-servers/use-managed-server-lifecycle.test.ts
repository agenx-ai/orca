// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  OrcadManagedDeferral,
  OrcadManagedDeployResult,
  OrcadManagedEndTerminalsAndUpdateResult,
  OrcadManagedRuntimeStatus
} from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import type { OrcadUpdateBlockingTerminals } from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import type { ManagedOrcadPreloadApi } from '../../../../../../preload/api/runtime/managed-orcad-api'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'

const store = vi.hoisted(() => ({
  state: {
    sshConnectionStates: new Map<string, { managedServer?: unknown }>(),
    remoteServerUpdates: new Map<string, { phase?: string }>()
  },
  listeners: new Set<() => void>()
}))

vi.mock('sonner', () => ({ toast: { message: vi.fn(), error: vi.fn() } }))
vi.mock('@/store/index', async () => {
  const { useSyncExternalStore } = await import('react')
  const subscribe = (listener: () => void): (() => void) => {
    store.listeners.add(listener)
    return () => store.listeners.delete(listener)
  }
  const useAppStore = Object.assign(
    <T>(selector: (state: typeof store.state) => T): T =>
      useSyncExternalStore(subscribe, () => selector(store.state)),
    {
      getState: () => store.state,
      getInitialState: () => store.state,
      subscribe,
      subscribeKeys: (_keys: readonly string[], listener: () => void) => subscribe(listener)
    }
  )
  return { useAppStore }
})

import { useManagedServerLifecycle } from './use-managed-server-lifecycle'

const environment: PublicKnownRuntimeEnvironment = {
  id: 'env-1',
  name: 'Build box',
  source: 'manual',
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: null,
  runtimeId: null,
  preferredEndpointId: 'default',
  endpoints: [],
  orcadDeployment: {
    sshTargetId: 'ssh-1',
    sshTargetGeneration: 1,
    localPort: 4100,
    remotePort: 4200
  }
}
const terminalsDeferral: OrcadManagedDeferral = {
  outcome: 'deferred',
  candidateVersion: 'v2',
  code: 'orcad_update_terminals_running',
  reason: 'terminals'
}
const uncountedDeferral: OrcadManagedDeferral = {
  ...terminalsDeferral,
  code: 'orcad_update_terminal_census_unavailable'
}
const updated: OrcadManagedDeployResult = { outcome: 'updated', environment, activeVersion: 'v2' }
const blocking: OrcadUpdateBlockingTerminals = {
  terminals: [
    {
      handle: 'term_a',
      ptyId: 'pty-a',
      cwd: '/srv/app',
      foregroundProcess: 'vim',
      fate: 'kept',
      runsIn: 'daemon',
      daemonProtocol: 61
    },
    {
      handle: 'term_b',
      ptyId: 'pty-b',
      cwd: '/srv/api',
      foregroundProcess: 'node',
      fate: 'ends',
      runsIn: 'in-process',
      daemonProtocol: null
    },
    {
      handle: 'term_c',
      ptyId: 'pty-c',
      cwd: '/srv/web',
      foregroundProcess: null,
      fate: 'unknown',
      runsIn: null,
      daemonProtocol: null
    }
  ],
  unlisted: 0,
  uncounted: false,
  idleProvable: true
}

const attempted = (
  update: OrcadManagedDeployResult,
  counts: Partial<{
    closed: number
    stillRunning: number
    unconfirmed: number
    notClosed: number
  }> = {}
) => ({
  outcome: 'attempted' as const,
  update,
  closed: 1,
  stillRunning: 0,
  unconfirmed: 0,
  notClosed: 0,
  ...counts
})

function statusOf(overrides: Partial<OrcadManagedRuntimeStatus>): OrcadManagedRuntimeStatus {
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
    ...overrides
  }
}

function fakeApi(statuses: OrcadManagedRuntimeStatus[]) {
  const api = {
    // Each read returns the next status; the last one repeats.
    getStatus: vi.fn(async () => (statuses.length > 1 ? statuses.shift()! : statuses[0]!)),
    update: vi.fn(async () => terminalsDeferral),
    listUpdateBlockingTerminals: vi.fn(async () => blocking),
    endTerminalsAndUpdate: vi.fn<ManagedOrcadPreloadApi['endTerminalsAndUpdate']>(async () =>
      attempted(updated)
    ),
    setUpdateWhenIdle: vi.fn(async () => {})
  }
  return api
}

function render(api: ReturnType<typeof fakeApi>) {
  return renderHook(() =>
    useManagedServerLifecycle({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hook calls only the methods this fake defines
      api: api as unknown as ManagedOrcadPreloadApi,
      environment,
      onChanged: () => {}
    })
  )
}

function publishHostServerStatus(managedServer: unknown): void {
  store.state = {
    sshConnectionStates: new Map([['ssh-1', { managedServer }]]),
    remoteServerUpdates: new Map()
  }
  for (const listener of store.listeners) {
    listener()
  }
}

describe('useManagedServerLifecycle blocked update', () => {
  beforeEach(() => {
    store.state = {
      sshConnectionStates: new Map(),
      remoteServerUpdates: new Map()
    }
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('asks with the listed terminals when terminals defer Update', async () => {
    const api = fakeApi([statusOf({})])
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate?.terminals).toEqual(blocking))
    expect(result.current.blockedUpdate).toMatchObject({ incumbentVersion: 'v1', uncounted: false })
  })

  it('does not ask for a deferral terminals did not cause', async () => {
    const api = fakeApi([statusOf({})])
    api.update.mockResolvedValueOnce({
      ...terminalsDeferral,
      code: 'orcad_activation_policy_refused'
    })
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    expect(result.current.blockedUpdate).toBeNull()
    expect(api.listUpdateBlockingTerminals).not.toHaveBeenCalled()
  })

  it('ends only the terminals that end, then closes once the update lands', async () => {
    const api = fakeApi([statusOf({})])
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate?.terminals).not.toBeNull())
    await act(() => result.current.run('endTerminalsAndUpdate'))
    expect(api.endTerminalsAndUpdate).toHaveBeenCalledWith({
      selector: 'env-1',
      handles: ['term_b'],
      pastLiveTerminals: { incumbentVersion: 'v1' }
    })
    expect(result.current.blockedUpdate).toBeNull()
  })

  it('forces fully past a daemon that could not count its terminals', async () => {
    const api = fakeApi([statusOf({})])
    api.update.mockResolvedValueOnce(uncountedDeferral)
    api.listUpdateBlockingTerminals.mockResolvedValueOnce({
      terminals: blocking.terminals.map((terminal) => ({ ...terminal, fate: 'ends' as const })),
      unlisted: null,
      uncounted: true,
      idleProvable: true
    })
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate?.terminals).not.toBeNull())
    await act(() => result.current.run('endTerminalsAndUpdate'))
    expect(api.endTerminalsAndUpdate).toHaveBeenCalledWith({
      selector: 'env-1',
      handles: ['term_a', 'term_b', 'term_c'],
      pastLiveTerminals: { incumbentVersion: 'v1', uncounted: true }
    })
  })

  it('asks again with a fresh list when terminals still block after ending them', async () => {
    const api = fakeApi([statusOf({})])
    api.endTerminalsAndUpdate.mockResolvedValueOnce(attempted(terminalsDeferral))
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate?.terminals).not.toBeNull())
    await act(() => result.current.run('endTerminalsAndUpdate'))
    await waitFor(() => expect(api.listUpdateBlockingTerminals).toHaveBeenCalledTimes(2))
    // Ended, yet still deferred: the dialog says why, without claiming nothing was ended.
    expect(result.current.blockedUpdate?.endRefusal).toEqual({ reason: 'terminals', ended: 'all' })
  })

  it('never says the confirmed terminals ended when some were only closed', async () => {
    for (const counts of [{ unconfirmed: 1 }, { stillRunning: 1 }, { notClosed: 1 }]) {
      const api = fakeApi([statusOf({})])
      api.endTerminalsAndUpdate.mockResolvedValueOnce(attempted(terminalsDeferral, counts))
      const { result, unmount } = render(api)
      await waitFor(() => expect(result.current.status).not.toBeNull())
      await act(() => result.current.run('update'))
      await waitFor(() => expect(result.current.blockedUpdate?.terminals).not.toBeNull())
      await act(() => result.current.run('endTerminalsAndUpdate'))
      await waitFor(() =>
        expect(result.current.blockedUpdate?.endRefusal).toEqual({
          reason: 'terminals',
          ended: 'partial'
        })
      )
      unmount()
    }
  })

  it('is voided only by a status read begun after the confirmation opened', async () => {
    // The row read before the update still shows the old build; only the read after it may void the dialog.
    let release: (status: OrcadManagedRuntimeStatus) => void = () => {}
    const api = fakeApi([statusOf({ activeVersion: 'v0' })])
    api.update.mockResolvedValueOnce({ ...terminalsDeferral, incumbentVersion: 'v1' })
    const { result } = render(api)
    await waitFor(() => expect(result.current.status?.activeVersion).toBe('v0'))
    api.getStatus.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve
      })
    )
    await act(() => result.current.run('update'))
    expect(result.current.blockedUpdate).toMatchObject({ incumbentVersion: 'v1' })
    await act(async () => release(statusOf({ activeVersion: 'v2' })))
    await waitFor(() => expect(result.current.status?.activeVersion).toBe('v2'))
    expect(result.current.blockedUpdate).toBeNull()
  })

  it('updates past counted terminals, ending none, when the host could not list them', async () => {
    const api = fakeApi([statusOf({})])
    api.listUpdateBlockingTerminals.mockRejectedValueOnce(new Error('terminal.list failed'))
    api.endTerminalsAndUpdate.mockResolvedValueOnce(attempted(updated, { closed: 0 }))
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate?.listError).not.toBeNull())
    await act(() => result.current.run('endTerminalsAndUpdate'))
    expect(api.endTerminalsAndUpdate).toHaveBeenCalledWith(expect.objectContaining({ handles: [] }))
  })

  it('asks for the build the deferral names even when no status could be read', async () => {
    const api = fakeApi([statusOf({})])
    api.getStatus.mockRejectedValue(new Error('unreachable'))
    api.update.mockResolvedValueOnce({ ...terminalsDeferral, incumbentVersion: 'v1' })
    const { result } = render(api)
    await waitFor(() => expect(result.current.statusError).toBe('unreachable'))
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate?.terminals).toEqual(blocking))
    expect(result.current.blockedUpdate?.incumbentVersion).toBe('v1')
  })

  it('keeps a dialog closed while its action ran closed, and reports the result', async () => {
    const { toast } = await import('sonner')
    const api = fakeApi([statusOf({})])
    let finish: (value: OrcadManagedEndTerminalsAndUpdateResult) => void = () => {}
    api.endTerminalsAndUpdate.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate?.terminals).not.toBeNull())
    let running: Promise<void> = Promise.resolve()
    act(() => {
      running = result.current.run('endTerminalsAndUpdate')
    })
    act(() => result.current.closeBlockedUpdate())
    vi.mocked(toast.message).mockClear()
    await act(async () => {
      finish(attempted(terminalsDeferral))
      await running
    })
    expect(result.current.blockedUpdate).toBeNull()
    expect(api.listUpdateBlockingTerminals).toHaveBeenCalledTimes(1)
    expect(vi.mocked(toast.message)).toHaveBeenCalled()
  })

  it('offers no forced update past an uncounted host that cannot list its terminals', async () => {
    const api = fakeApi([statusOf({})])
    api.update.mockResolvedValueOnce(uncountedDeferral)
    api.listUpdateBlockingTerminals.mockRejectedValueOnce(new Error('terminal.list failed'))
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() =>
      expect(result.current.blockedUpdate?.listError).toBe('terminal.list failed')
    )
    await act(() => result.current.run('endTerminalsAndUpdate'))
    expect(api.endTerminalsAndUpdate).not.toHaveBeenCalled()
  })

  it('ends terminals once for a double click', async () => {
    const api = fakeApi([statusOf({})])
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate?.terminals).not.toBeNull())
    const run = result.current.run
    await act(() => Promise.all([run('endTerminalsAndUpdate'), run('endTerminalsAndUpdate')]))
    expect(api.endTerminalsAndUpdate).toHaveBeenCalledTimes(1)
  })

  it('closes the confirmation, ending nothing, when the host moved past what was confirmed', async () => {
    const api = fakeApi([statusOf({})])
    api.endTerminalsAndUpdate.mockResolvedValueOnce({ outcome: 'stale', reason: 'version-changed' })
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate?.terminals).not.toBeNull())
    await act(() => result.current.run('endTerminalsAndUpdate'))
    expect(result.current.blockedUpdate).toBeNull()
  })

  it('drops the confirmation once the host runs another build', async () => {
    const api = fakeApi([statusOf({}), statusOf({}), statusOf({ activeVersion: 'v2' })])
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate).not.toBeNull())
    await act(() => result.current.loadStatus())
    await waitFor(() => expect(result.current.status?.activeVersion).toBe('v2'))
    expect(result.current.blockedUpdate).toBeNull()
    await act(() => result.current.run('endTerminalsAndUpdate'))
    expect(api.endTerminalsAndUpdate).not.toHaveBeenCalled()
  })

  it('voids the confirmation when a status broadcast reports another build', async () => {
    const api = fakeApi([statusOf({}), statusOf({}), statusOf({ activeVersion: 'v2' })])
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate).not.toBeNull())
    act(() =>
      publishHostServerStatus({
        kind: 'managed',
        environmentId: 'env-1',
        update: { state: 'deferred' }
      })
    )
    await waitFor(() => expect(result.current.status?.activeVersion).toBe('v2'))
    expect(result.current.blockedUpdate).toBeNull()
    await act(() => result.current.run('endTerminalsAndUpdate'))
    expect(api.endTerminalsAndUpdate).not.toHaveBeenCalled()
  })

  it('voids the confirmation when a status broadcast reports a recovery', async () => {
    const api = fakeApi([
      statusOf({}),
      statusOf({}),
      statusOf({
        recovery: {
          operation: 'activate',
          phase: 'candidate-ready',
          version: 'v2',
          startedAt: '2026-11-29T00:00:00Z'
        }
      })
    ])
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await waitFor(() => expect(result.current.blockedUpdate).not.toBeNull())
    act(() =>
      publishHostServerStatus({
        kind: 'managed',
        environmentId: 'env-1',
        update: { state: 'deferred' }
      })
    )
    await waitFor(() => expect(result.current.status?.recovery).not.toBeNull())
    expect(result.current.blockedUpdate).toBeNull()
    await act(() => result.current.run('endTerminalsAndUpdate'))
    expect(api.endTerminalsAndUpdate).not.toHaveBeenCalled()
  })

  it('re-reads status only when the host status broadcast changes', async () => {
    const api = fakeApi([statusOf({})])
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    act(() => publishHostServerStatus({ kind: 'managed', environmentId: 'env-1' }))
    await waitFor(() => expect(api.getStatus).toHaveBeenCalledTimes(2))
    await act(async () => publishHostServerStatus({ kind: 'managed', environmentId: 'env-1' }))
    expect(api.getStatus).toHaveBeenCalledTimes(2)
    act(() =>
      publishHostServerStatus({
        kind: 'managed',
        environmentId: 'env-1',
        update: { state: 'deferred' }
      })
    )
    await waitFor(() => expect(api.getStatus).toHaveBeenCalledTimes(3))
  })

  it.each(['updated', 'current', 'available', 'failed'])(
    're-reads status once a dialog update attempt ends as %s',
    async (phase) => {
      const publishEntry = (next: string): void => {
        store.state = { ...store.state, remoteServerUpdates: new Map([['env-1', { phase: next }]]) }
        for (const listener of store.listeners) {
          listener()
        }
      }
      const api = fakeApi([statusOf({})])
      const { result } = render(api)
      await waitFor(() => expect(result.current.status).not.toBeNull())
      await act(async () => publishEntry('restarting'))
      expect(api.getStatus).toHaveBeenCalledTimes(1)
      await act(async () => publishEntry(phase))
      expect(api.getStatus).toHaveBeenCalledTimes(2)
    }
  )

  it('arms and cancels the update that waits for terminals to end', async () => {
    const api = fakeApi([statusOf({})])
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    await act(() => result.current.run('updateWhenIdle'))
    expect(api.setUpdateWhenIdle).toHaveBeenLastCalledWith({ selector: 'env-1', armed: true })
    expect(result.current.blockedUpdate).toBeNull()
    await act(() => result.current.run('cancelUpdateWhenIdle'))
    expect(api.setUpdateWhenIdle).toHaveBeenLastCalledWith({ selector: 'env-1', armed: false })
  })

  it('never ends terminals from Not now', async () => {
    const api = fakeApi([statusOf({})])
    const { result } = render(api)
    await waitFor(() => expect(result.current.status).not.toBeNull())
    await act(() => result.current.run('update'))
    act(() => result.current.closeBlockedUpdate())
    expect(result.current.blockedUpdate).toBeNull()
    await act(() => result.current.run('endTerminalsAndUpdate'))
    expect(api.endTerminalsAndUpdate).not.toHaveBeenCalled()
  })

  it('clears a stale deferral once an update elsewhere lands', async () => {
    const deferredUpdate = { ...terminalsDeferral, deferredAt: '2026-11-29T00:00:00Z' }
    const api = fakeApi([
      statusOf({ deferredUpdate }),
      statusOf({ activeVersion: 'v2', deferredUpdate: null })
    ])
    const { result } = render(api)
    await waitFor(() => expect(result.current.status?.deferredUpdate).not.toBeNull())
    act(() => publishHostServerStatus({ kind: 'managed', environmentId: 'env-1' }))
    await waitFor(() => expect(result.current.status?.deferredUpdate).toBeNull())
    expect(result.current.status?.activeVersion).toBe('v2')
  })

  it('follows a waiting update until it lands', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const api = fakeApi([
      statusOf({ updateWhenIdle: true }),
      statusOf({ updateWhenIdle: true }),
      statusOf({ activeVersion: 'v2' })
    ])
    const { result } = render(api)
    await waitFor(() => expect(result.current.status?.updateWhenIdle).toBe(true))
    await act(() => vi.advanceTimersByTimeAsync(40_000))
    await waitFor(() => expect(result.current.status?.activeVersion).toBe('v2'))
    expect(result.current.status?.updateWhenIdle).toBeUndefined()
  })
})
