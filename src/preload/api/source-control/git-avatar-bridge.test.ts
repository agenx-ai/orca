import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GIT_AVATAR_NETWORK_UNAVAILABLE } from '../../../shared/connector-avatar-scheme'
import { gitAvatarApi } from './git-avatar-bridge'

const mocks = vi.hoisted(() => ({
  on: vi.fn(),
  removeListener: vi.fn(),
  invoke: vi.fn()
}))

vi.mock('electron', () => ({
  ipcRenderer: {
    on: mocks.on,
    removeListener: mocks.removeListener,
    invoke: mocks.invoke
  }
}))

let listeners = new Map<string, Set<(...args: unknown[]) => void>>()

function emit(channel: string, ...args: unknown[]): void {
  for (const listener of listeners.get(channel) ?? []) {
    listener(...args)
  }
}

beforeEach(() => {
  listeners = new Map()
  mocks.on
    .mockReset()
    .mockImplementation((channel: string, listener: (...args: unknown[]) => void) => {
      const registered = listeners.get(channel) ?? new Set()
      registered.add(listener)
      listeners.set(channel, registered)
    })
  mocks.removeListener
    .mockReset()
    .mockImplementation((channel: string, listener: (...args: unknown[]) => void) => {
      listeners.get(channel)?.delete(listener)
    })
  mocks.invoke.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('git avatar preload bridge', () => {
  it('delivers main-process network unavailable events to the subscriber callback', async () => {
    mocks.invoke.mockResolvedValueOnce(false)
    const callback = vi.fn()

    const unsubscribe = gitAvatarApi.onAvatarNetworkUnavailable(callback)
    expect(mocks.on).toHaveBeenCalledWith(GIT_AVATAR_NETWORK_UNAVAILABLE, expect.any(Function))
    expect(mocks.invoke).toHaveBeenCalledWith(GIT_AVATAR_NETWORK_UNAVAILABLE)

    emit(GIT_AVATAR_NETWORK_UNAVAILABLE)
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith(true)

    unsubscribe()
  })

  it('reports the initial unavailable state when the invoke resolves true while subscribed', async () => {
    mocks.invoke.mockResolvedValueOnce(true)
    const callback = vi.fn()

    const unsubscribe = gitAvatarApi.onAvatarNetworkUnavailable(callback)
    await vi.waitFor(() => {
      expect(callback).toHaveBeenCalledWith(false)
    })
    expect(callback).toHaveBeenCalledTimes(1)

    unsubscribe()
  })

  it('removes the listener on unsubscribe and ignores a pending invoke result', async () => {
    const pending = Promise.withResolvers<boolean>()
    mocks.invoke.mockReturnValueOnce(pending.promise)
    const callback = vi.fn()

    const unsubscribe = gitAvatarApi.onAvatarNetworkUnavailable(callback)
    const registered = [...(listeners.get(GIT_AVATAR_NETWORK_UNAVAILABLE) ?? [])]
    expect(registered).toHaveLength(1)

    unsubscribe()
    expect(mocks.removeListener).toHaveBeenCalledWith(GIT_AVATAR_NETWORK_UNAVAILABLE, registered[0])
    expect(listeners.get(GIT_AVATAR_NETWORK_UNAVAILABLE)?.size ?? 0).toBe(0)

    emit(GIT_AVATAR_NETWORK_UNAVAILABLE)
    pending.resolve(true)
    await pending.promise
    await Promise.resolve()
    expect(callback).not.toHaveBeenCalled()
  })
})
