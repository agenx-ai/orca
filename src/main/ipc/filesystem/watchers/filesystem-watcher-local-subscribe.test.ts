import { beforeEach, describe, expect, it, vi } from 'vitest'

const subscribe = vi.hoisted(() => vi.fn())
vi.mock('../watcher-process/parcel-watcher-process', () => ({
  subscribeViaWatcherProcess: subscribe
}))

import { subscribeLocalWatcherProcess } from './filesystem-watcher-local-subscribe'

const callback = vi.fn()
const hooks = {}
const subscription = { unsubscribe: vi.fn(async () => {}) }

beforeEach(() => {
  subscribe.mockReset()
})

describe('local watcher process subscription', () => {
  it('retries with pruned .git markers after an initial permission error', async () => {
    subscribe
      .mockRejectedValueOnce(new Error('EACCES: permission denied, scandir .git'))
      .mockResolvedValueOnce(subscription)

    await expect(subscribeLocalWatcherProcess('/repo', callback, hooks)).resolves.toBe(subscription)

    expect(subscribe).toHaveBeenCalledTimes(2)
    expect(subscribe.mock.calls[0][0]).toBe('/repo')
    expect(subscribe.mock.calls[0][1]).toBe(callback)
    expect(subscribe.mock.calls[0][2]).not.toEqual(subscribe.mock.calls[1][2])
    const firstGlobs: string[] = subscribe.mock.calls[0][2].ignoreGlobs
    const secondGlobs: string[] = subscribe.mock.calls[1][2].ignoreGlobs
    expect(firstGlobs.some((glob) => new RegExp(glob).test('.git/HEAD'))).toBe(true)
    expect(firstGlobs.some((glob) => new RegExp(glob).test('.git'))).toBe(false)
    expect(secondGlobs.some((glob) => new RegExp(glob).test('.git'))).toBe(true)
  })

  it('rethrows non-permission failures without retrying', async () => {
    const error = new Error('ENOENT: no such file or directory')
    subscribe.mockRejectedValueOnce(error)

    await expect(subscribeLocalWatcherProcess('/repo', callback, hooks)).rejects.toBe(error)
    expect(subscribe).toHaveBeenCalledTimes(1)
  })
})
