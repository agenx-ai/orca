// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import type { SshConnectionState } from '../../../../../../shared/remote-runtime/ssh/ssh-types'
import { createGitStatusRefreshScheduler } from './git-status-refresh-scheduler'
import { useGitStatusWindowPresence } from './use-git-status-window-presence'
import { useWorktreeGitSshStatus } from './use-worktree-git-ssh-status'

vi.mock('@/lib/window-activity/window-visibility-interval', () => ({ isWindowVisible: () => true }))
vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return {
    useAppStore: create(() => ({
      sshConnectionStates: new Map(),
      sshStateByEnvironment: new Map(),
      runtimeStatusByEnvironmentId: new Map()
    }))
  }
})

const initialStore = useAppStore.getState()
const connected: SshConnectionState = {
  targetId: 'ssh-only',
  status: 'connected',
  error: null,
  reconnectAttempt: 0
}
const disconnected: SshConnectionState = { ...connected, status: 'disconnected' }

function setup(environmentId: string | null, autorefresh = true) {
  const readStatus = vi.fn<Parameters<typeof createGitStatusRefreshScheduler>[0]>(async () => {})
  const scheduler = createGitStatusRefreshScheduler(readStatus, {
    safetyIntervalMs: 60_000,
    activityDebounceMs: 125,
    activityMinGapMs: 3000,
    slowTaskBackoff: { idleMultiplier: 1, changeSignalMultiplier: 1, maxIntervalMs: 300_000 }
  })
  const schedulerRef = { current: scheduler }
  const { unmount } = renderHook(() => {
    const target =
      environmentId === null
        ? ({ kind: 'local' } as const)
        : ({ kind: 'environment', environmentId } as const)
    const ssh = useWorktreeGitSshStatus(
      { id: 'worktree', hostId: 'ssh:ssh-only' },
      null,
      'ssh:ssh-only',
      target
    )
    useGitStatusWindowPresence(schedulerRef, ssh.ready || ssh.probe, null, ssh, autorefresh)
  })
  return {
    readStatus,
    scheduler,
    dispose: () => {
      unmount()
      scheduler.dispose()
    }
  }
}

function setPairedSnapshot(
  state: SshConnectionState | undefined,
  targetsHydrated = true,
  transport: 'ready' | 'connecting' = 'ready'
): void {
  useAppStore.setState({
    sshStateByEnvironment: new Map([
      [
        'hub',
        {
          connectionStates: new Map(state ? [[state.targetId, state]] : []),
          targetLabels: new Map(),
          targetGenerations: new Map(),
          removedTargetLabels: new Map(),
          targetsHydrated
        }
      ]
    ]),
    runtimeStatusByEnvironmentId: new Map([
      [
        'hub',
        {
          checkedAt: 0,
          status: null,
          snapshot: {
            environmentId: 'hub',
            pairingRevision: 1,
            sequence: 1,
            checkedAt: 0,
            transport,
            verification: 'verified',
            status: null
          }
        }
      ]
    ])
  })
}

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStore)
  vi.useRealTimers()
})

it('refreshes a stamp-only SSH worktree on reconnection even without status polling', () => {
  useAppStore.setState({ sshConnectionStates: new Map([['ssh-only', disconnected]]) })
  const { readStatus, dispose } = setup(null)
  expect(readStatus).not.toHaveBeenCalled()
  act(() => useAppStore.setState({ sshConnectionStates: new Map([['ssh-only', connected]]) }))
  expect(readStatus).toHaveBeenCalledWith({ reason: 'activity', signal: expect.any(AbortSignal) })
  dispose()
})

it('keeps initial and delegated reads when scoped autorefresh is off', async () => {
  vi.useFakeTimers()
  useAppStore.setState({ sshConnectionStates: new Map([['ssh-only', connected]]) })
  const { readStatus, scheduler, dispose } = setup(null, false)
  expect(readStatus).toHaveBeenCalledTimes(1)
  act(() => document.dispatchEvent(new Event('visibilitychange')))
  await vi.advanceTimersByTimeAsync(60_000)
  expect(readStatus).toHaveBeenCalledTimes(1)

  await scheduler.refreshAndWait()
  expect(readStatus).toHaveBeenCalledTimes(2)
  dispose()
})

it('does not abort or restart a worktree status read across a paired SSH mirror gap', async () => {
  vi.useFakeTimers()
  setPairedSnapshot(connected)
  const { readStatus, scheduler, dispose } = setup('hub')
  const pending = Promise.withResolvers<void>()
  readStatus.mockReturnValueOnce(pending.promise)
  scheduler.refreshNow()
  const [{ signal }] = readStatus.mock.calls[0]
  act(() => setPairedSnapshot(undefined, false))
  act(() => setPairedSnapshot(undefined))
  act(() => setPairedSnapshot(connected))
  expect(signal.aborted).toBe(false)
  pending.resolve()
  await vi.advanceTimersByTimeAsync(3000)
  expect(readStatus).toHaveBeenCalledTimes(1)
  dispose()
})

it('probes once when the owning runtime is ready but hydration never reports the SSH target state', async () => {
  vi.useFakeTimers()
  setPairedSnapshot(disconnected)
  const { readStatus, dispose } = setup('hub')
  act(() => setPairedSnapshot(undefined, false, 'connecting'))
  expect(readStatus).not.toHaveBeenCalled()
  act(() => setPairedSnapshot(undefined, false))
  expect(readStatus).toHaveBeenCalledWith({ reason: 'activity', signal: expect.any(AbortSignal) })
  act(() => setPairedSnapshot(undefined))
  act(() => setPairedSnapshot(connected))
  await vi.advanceTimersByTimeAsync(60_000)
  expect(readStatus).toHaveBeenCalledTimes(1)
  dispose()
})
