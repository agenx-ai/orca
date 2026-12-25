import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fenceHostSpawnsForManagedUpdate,
  resetManagedUpdateSpawnFencesForTests,
  waitForManagedUpdateSpawnFence
} from './orcad-managed-update-spawn-fence'

describe('managed update spawn fence', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    resetManagedUpdateSpawnFencesForTests()
    vi.useRealTimers()
  })

  it('holds a pane start until the update releases the host', async () => {
    const release = fenceHostSpawnsForManagedUpdate('env-1')
    let admitted: boolean | null = null
    void waitForManagedUpdateSpawnFence('env-1', 'terminal.create', 30_000).then((value) => {
      admitted = value
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(admitted).toBeNull()
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(admitted).toBe(true)
  })

  it('refuses a start the update outlasts, before the caller gives up', async () => {
    fenceHostSpawnsForManagedUpdate('env-1')
    const admitted = waitForManagedUpdateSpawnFence('env-1', 'terminal.recoverPane', 10_000)
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(admitted).resolves.toBe(false)
  })

  it('passes other calls and other hosts', async () => {
    fenceHostSpawnsForManagedUpdate('env-1')
    await expect(waitForManagedUpdateSpawnFence('env-1', 'terminal.send', 10_000)).resolves.toBe(
      true
    )
    await expect(waitForManagedUpdateSpawnFence('env-2', 'terminal.create', 10_000)).resolves.toBe(
      true
    )
  })

  it('stays fenced until every overlapping update releases', async () => {
    const first = fenceHostSpawnsForManagedUpdate('env-1')
    const second = fenceHostSpawnsForManagedUpdate('env-1')
    first()
    const admitted = waitForManagedUpdateSpawnFence('env-1', 'terminal.create', 10_000)
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(admitted).resolves.toBe(false)
    second()
    await expect(waitForManagedUpdateSpawnFence('env-1', 'terminal.create', 10_000)).resolves.toBe(
      true
    )
  })
})
