import { afterEach, describe, expect, it, vi } from 'vitest'

const watchWindowsMock = vi.hoisted(() => vi.fn())
vi.mock('./windows-file-watch', () => ({
  watchWindowsRuntimeFileExplorer: watchWindowsMock
}))

import { WindowsRuntimeWatchPool } from './windows-runtime-watch-pool'
import {
  hasCoveringRuntimeWatchRoot,
  unregisterRuntimeWatchedRoot
} from './runtime-watcher-event-observers'

describe('WindowsRuntimeWatchPool watched-root registration (#3)', () => {
  const missingRoot = 'C:\\missing-watch-root'
  const validRoot = 'C:\\valid-watch-root'

  afterEach(() => {
    watchWindowsMock.mockReset()
    unregisterRuntimeWatchedRoot(missingRoot)
    unregisterRuntimeWatchedRoot(validRoot)
  })

  it('does not leak watched-root registration when native watch throws synchronously', async () => {
    watchWindowsMock.mockImplementationOnce(() => {
      throw new Error('ENOENT: no such file or directory')
    })

    const pool = new WindowsRuntimeWatchPool()
    await expect(
      pool.watch(
        missingRoot,
        () => undefined,
        () => undefined
      )
    ).rejects.toThrow(/ENOENT/)
    expect(hasCoveringRuntimeWatchRoot(missingRoot)).toBe(false)
  })

  it('registers watched root only after native watch succeeds and unregisters on close', async () => {
    watchWindowsMock.mockImplementationOnce(() => async () => undefined)

    const pool = new WindowsRuntimeWatchPool()
    const unwatch = await pool.watch(
      validRoot,
      () => undefined,
      () => undefined
    )
    expect(hasCoveringRuntimeWatchRoot(validRoot)).toBe(true)

    await unwatch()
    expect(hasCoveringRuntimeWatchRoot(validRoot)).toBe(false)
  })
})
