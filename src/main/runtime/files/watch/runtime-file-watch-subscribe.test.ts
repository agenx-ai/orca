import { beforeEach, describe, expect, it, vi } from 'vitest'

const subscribe = vi.hoisted(() => vi.fn())
vi.mock('../../../ipc/filesystem/watcher-process/parcel-watcher-process', () => ({
  subscribeViaRuntimeWatcherProcess: subscribe
}))

import { subscribeRuntimeFileWatchProcess } from './runtime-file-watch-subscribe'

const callback = vi.fn()
const hooks = {}
const subscription = { unsubscribe: vi.fn(async () => {}) }

beforeEach(() => {
  subscribe.mockReset()
})

describe('runtime file watch process subscription', () => {
  it('retries with pruned .git markers after an initial permission error', async () => {
    subscribe
      .mockRejectedValueOnce(new Error('EPERM: operation not permitted'))
      .mockResolvedValueOnce(subscription)

    await expect(subscribeRuntimeFileWatchProcess('/repo', callback, hooks)).resolves.toBe(
      subscription
    )

    expect(subscribe).toHaveBeenCalledTimes(2)
    const first = subscribe.mock.calls[0]
    const second = subscribe.mock.calls[1]
    expect(first[0]).toBe('/repo')
    expect(first[1]).toBe(callback)
    expect(first[2]).not.toEqual(second[2])
    const firstGlobs: string[] = first[2].ignoreGlobs
    const secondGlobs: string[] = second[2].ignoreGlobs
    expect(firstGlobs.some((glob) => new RegExp(glob).test('.git/HEAD'))).toBe(true)
    expect(firstGlobs.some((glob) => new RegExp(glob).test('.git'))).toBe(false)
    expect(secondGlobs.some((glob) => new RegExp(glob).test('.git'))).toBe(true)
  })

  it('rethrows non-permission failures without retrying', async () => {
    const error = new Error('boom')
    subscribe.mockRejectedValueOnce(error)

    await expect(subscribeRuntimeFileWatchProcess('/repo', callback, hooks)).rejects.toBe(error)
    expect(subscribe).toHaveBeenCalledTimes(1)
  })
})
