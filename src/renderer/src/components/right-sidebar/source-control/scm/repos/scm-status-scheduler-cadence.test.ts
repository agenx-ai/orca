import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScmReadRequest, ScmSchedulerInput } from './scm-status-types'
import type { ScmRepo } from './scm-repo-types'
import { ScmStatusScheduler } from './scm-status-scheduler'

type PendingStatus = {
  name: string
  tier: ScmReadRequest['tier']
  at: number
  resolve: () => void
}

function repo(name: string, overrides: Partial<ScmRepo> = {}): ScmRepo {
  return {
    key: `env:pve::nested:root:${name}`,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: `nested:root:${name}`,
    worktreePath: `/work/root/${name}`,
    executionHostId: 'runtime:pve',
    connectionId: null,
    target: { kind: 'environment', environmentId: 'pve' },
    name,
    pathLabel: name,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: { relativePath: name, displayName: name, depth: 1, branch: 'main' },
    initialBranch: 'main',
    ...overrides
  }
}

function setup(options: { pollSlowdown?: () => number; isHuge?: (repo: ScmRepo) => boolean } = {}) {
  const statusReads: PendingStatus[] = []
  const refReads: { name: string; at: number }[] = []
  const scheduler = new ScmStatusScheduler({
    readStatus: (target, request) =>
      new Promise((resolve) => {
        statusReads.push({
          name: target.name,
          tier: request.tier,
          at: Date.now(),
          resolve
        })
      }),
    sampleRefs: async (target) => {
      refReads.push({ name: target.name, at: Date.now() })
      return false
    },
    ownerRefresh: () => null,
    isReachable: () => true,
    isHuge: options.isHuge ?? (() => false),
    hasStatus: () => false,
    refsRevision: () => 0,
    windowVisible: () => true,
    pollSlowdown: options.pollSlowdown ?? (() => 1),
    subscribeWindow: () => () => {},
    now: () => Date.now()
  })
  return { scheduler, statusReads, refReads }
}

function input(
  scopeKey: string,
  repos: ScmRepo[],
  extra: Partial<ScmSchedulerInput> = {}
): ScmSchedulerInput {
  return {
    scopeKey,
    repos,
    selectedKeys: [],
    autorefresh: true,
    panelVisible: true,
    ...extra
  }
}

async function flushReads(reads: PendingStatus[]): Promise<void> {
  for (let round = 0; round < 20; round += 1) {
    const pending = reads.splice(0)
    if (pending.length === 0) {
      await vi.advanceTimersByTimeAsync(0)
      if (reads.length === 0) {
        return
      }
      continue
    }
    for (const read of pending) {
      read.resolve()
    }
    await vi.advanceTimersByTimeAsync(0)
  }
}

async function advance(ms: number, reads: PendingStatus[]): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
  await flushReads(reads)
}

describe('scheduler cadences, unfocused gap and serial queue', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs selected 15s, unselected serial 60s and refs 180s on one virtual clock', async () => {
    const { scheduler, statusReads, refReads } = setup()
    const a = repo('cadence-a')
    const b = repo('cadence-b')
    const c = repo('cadence-c')
    scheduler.update(input('scope-cadence', [a, b, c], { selectedKeys: [a.key] }))
    const snaps: { kind: 'status' | 'refs'; name: string; at: number; tier?: string }[] = []
    const drain = async (ms: number): Promise<void> => {
      await vi.advanceTimersByTimeAsync(ms)
      for (let i = 0; i < 20; i += 1) {
        const reads = statusReads.splice(0)
        const refs = refReads.splice(0)
        if (reads.length === 0 && refs.length === 0) {
          break
        }
        for (const read of reads) {
          snaps.push({ kind: 'status', name: read.name, at: read.at, tier: read.tier })
          read.resolve()
        }
        for (const read of refs) {
          snaps.push({ kind: 'refs', name: read.name, at: read.at })
        }
        await vi.advanceTimersByTimeAsync(0)
      }
    }

    await drain(0)
    expect(
      snaps
        .filter((s) => s.kind === 'status')
        .map((s) => s.name)
        .sort()
    ).toEqual(['cadence-a', 'cadence-b', 'cadence-c'])
    expect(
      snaps
        .filter((s) => s.kind === 'refs')
        .map((s) => s.name)
        .sort()
    ).toEqual(['cadence-a', 'cadence-b', 'cadence-c'])
    snaps.length = 0

    await drain(14_999)
    expect(snaps).toEqual([])
    await drain(1)
    expect(snaps.map((s) => [s.kind, s.name, s.at])).toEqual([['status', 'cadence-a', 1_015_000]])
    snaps.length = 0

    await drain(14_999)
    expect(snaps).toEqual([])
    await drain(1)
    expect(snaps.map((s) => [s.kind, s.name, s.at])).toEqual([['status', 'cadence-a', 1_030_000]])
    snaps.length = 0

    await drain(14_999)
    expect(snaps).toEqual([])
    await drain(1)
    expect(snaps.map((s) => [s.kind, s.name, s.at])).toEqual([['status', 'cadence-a', 1_045_000]])
    snaps.length = 0

    await drain(14_999)
    expect(snaps).toEqual([])
    await drain(1)
    expect(
      snaps
        .filter((s) => s.kind === 'status')
        .map((s) => [s.name, s.at])
        .sort()
    ).toEqual([
      ['cadence-a', 1_060_000],
      ['cadence-b', 1_060_000],
      ['cadence-c', 1_060_000]
    ])
    snaps.length = 0

    await drain(119_999)
    expect(snaps.filter((s) => s.kind === 'refs')).toEqual([])
    snaps.length = 0
    await drain(1)
    expect(
      snaps
        .filter((s) => s.kind === 'refs')
        .map((s) => [s.name, s.at])
        .sort()
    ).toEqual([
      ['cadence-a', 1_180_000],
      ['cadence-b', 1_180_000],
      ['cadence-c', 1_180_000]
    ])
    scheduler.dispose()
  })

  it('stretches a file-triggered read by the unfocused signal gap', async () => {
    const { scheduler, statusReads } = setup({
      pollSlowdown: () => 4,
      isHuge: () => true
    })
    const huge = repo('unfocused-huge')
    scheduler.update(input('scope-unfocused', [huge], { selectedKeys: [huge.key] }))
    await advance(0, statusReads)
    expect(statusReads).toEqual([])

    await advance(10_000, statusReads)
    scheduler.filesChanged(new Set(['unfocused-huge']))
    await vi.advanceTimersByTimeAsync(49_999)
    expect(statusReads).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(statusReads).toHaveLength(1)
    expect(statusReads[0]?.at).toBe(1_060_000)
    statusReads[0]?.resolve()
    await vi.advanceTimersByTimeAsync(0)
    scheduler.dispose()
  })

  it('queues unselected repositories one at a time through the status pass', async () => {
    const { scheduler, statusReads } = setup()
    const selected = repo('queue-selected')
    const first = repo('queue-first')
    const second = repo('queue-second')
    scheduler.update(
      input('scope-queue', [selected, first, second], { selectedKeys: [selected.key] })
    )
    // Initial pass runs unselected repos serially, even after the selected read finished.
    await advance(0, statusReads)
    expect(statusReads).toEqual([])

    // At the 60s cadence only the first unselected repo starts.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(statusReads.filter((read) => read.name !== 'queue-selected').map((r) => r.name)).toEqual(
      ['queue-first']
    )
    // Resolve the selected poll and the first unselected read; then the second starts.
    for (const read of statusReads.splice(0)) {
      read.resolve()
    }
    await vi.advanceTimersByTimeAsync(0)
    expect(statusReads.map((read) => read.name)).toContain('queue-second')
    expect(statusReads.filter((read) => read.name === 'queue-second')).toHaveLength(1)
    for (const read of statusReads.splice(0)) {
      read.resolve()
    }
    await vi.advanceTimersByTimeAsync(0)
    scheduler.dispose()
  })
})

describe('scheduler minimum gap and huge repos', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(2_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('waits the full three-second minimum gap for an automatic selected read', async () => {
    const { scheduler, statusReads } = setup()
    const a = repo('gap-a')
    scheduler.update(input('scope-gap', [a], { selectedKeys: [a.key], autorefresh: false }))
    await advance(0, statusReads)
    expect(statusReads).toEqual([])

    scheduler.hostRegained(() => true)
    await vi.advanceTimersByTimeAsync(2999)
    expect(statusReads).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(statusReads).toHaveLength(1)
    expect(statusReads[0]?.at).toBe(2_003_000)
    statusReads[0]?.resolve()
    await vi.advanceTimersByTimeAsync(0)
  })

  it('reads a huge repo once, skips polling, and still reads when a file event arrives', async () => {
    const { scheduler, statusReads } = setup({ isHuge: () => true })
    const huge = repo('huge-only')
    scheduler.update(input('scope-huge', [huge], { selectedKeys: [huge.key] }))
    await advance(0, statusReads)
    expect(statusReads).toEqual([])

    await advance(180_000, statusReads)
    expect(statusReads).toEqual([])

    scheduler.filesChanged(new Set(['huge-only']))
    await vi.advanceTimersByTimeAsync(499)
    expect(statusReads).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(statusReads).toHaveLength(1)
    expect(statusReads[0]?.name).toBe('huge-only')
    statusReads[0]?.resolve()
    await vi.advanceTimersByTimeAsync(0)
  })
})
