import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScmRepo } from './scm-repo-types'
import { ScmStatusScheduler } from './scm-status-scheduler'
import type { ScmReadRequest, ScmSchedulerInput } from './scm-status-types'

function repo(name: string): ScmRepo {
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
    initialBranch: 'main'
  }
}

type Read = {
  name: string
  tier: string
  request: ScmReadRequest
  resolve: () => void
  reject: (error: Error) => void
}

function setup() {
  const reads: Read[] = []
  const revisions = new Map<string, number>()
  let visible = true
  let onVisibilityChange = (): void => {}
  const scheduler = new ScmStatusScheduler({
    readStatus: (target, request) =>
      new Promise((resolve, reject) =>
        reads.push({ name: target.name, tier: request.tier, request, resolve, reject })
      ),
    sampleRefs: async () => false,
    ownerRefresh: () => null,
    isReachable: () => true,
    isHuge: () => false,
    hasStatus: () => false,
    refsRevision: (worktreeId) => revisions.get(worktreeId) ?? 0,
    windowVisible: () => visible,
    pollSlowdown: () => 1,
    subscribeWindow: (onVisibility) => {
      onVisibilityChange = onVisibility
      return () => {}
    },
    now: () => Date.now()
  })
  return {
    scheduler,
    reads,
    names: () => reads.map((read) => read.name),
    setVisible: (next: boolean) => {
      visible = next
      onVisibilityChange()
    },
    bumpRevision: (target: ScmRepo) => {
      revisions.set(target.worktreeId, (revisions.get(target.worktreeId) ?? 0) + 1)
      scheduler.refsChanged()
    }
  }
}

function input(scopeKey: string, repos: ScmRepo[], extra: Partial<ScmSchedulerInput> = {}) {
  return {
    scopeKey,
    repos,
    selectedKeys: [],
    autorefresh: true,
    panelVisible: true,
    ...extra
  }
}

const settle = () => vi.advanceTimersByTimeAsync(0)

describe('ScmStatusScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('answers a refresh during a read with one more read at the highest tier', async () => {
    const { scheduler, reads } = setup()
    const a = repo('refresh-a')
    scheduler.update(input('scope-refresh', [a], { selectedKeys: [a.key] }))
    let refreshed = false
    void scheduler.refresh(a.key).then(() => {
      refreshed = true
    })
    reads[0].resolve()
    await settle()
    expect(refreshed).toBe(false)
    reads[1].resolve()
    await settle()
    expect(refreshed).toBe(true)
    expect(reads.map((read) => read.tier)).toEqual(['status', 'interactive'])
    scheduler.dispose()
  })

  it('stops the pass while hidden and repeats the dropped read before continuing', async () => {
    const { scheduler, reads, names, setVisible } = setup()
    const b = repo('hidden-b')
    const c = repo('hidden-c')
    scheduler.update(input('scope-hidden', [b, c]))
    setVisible(false)
    expect(reads[0].request.shouldApply()).toBe(false)
    reads[0].resolve()
    await settle()
    expect(names()).toEqual(['hidden-b'])
    setVisible(true)
    await vi.advanceTimersByTimeAsync(3000)
    reads[1].resolve()
    await settle()
    expect(names()).toEqual(['hidden-b', 'hidden-b', 'hidden-c'])
    scheduler.dispose()
  })

  it('does not apply a read that lands after the workspace changed', () => {
    const { scheduler, reads } = setup()
    const d = repo('scope-d')
    scheduler.update(input('scope-first', [d], { selectedKeys: [d.key] }))
    scheduler.update(input('scope-second', [repo('scope-e')]))
    expect(reads[0].request.shouldApply()).toBe(false)
    scheduler.dispose()
  })

  it('does not retry a failed first read of a non-polling repo when the panel reopens', async () => {
    const { scheduler, names, reads } = setup()
    const f = repo('failed-f')
    scheduler.update(input('scope-failed', [f], { autorefresh: false }))
    reads[0].reject(new Error('unreadable'))
    await settle()
    scheduler.update(input('scope-failed', [f], { autorefresh: false, panelVisible: false }))
    scheduler.update(input('scope-failed', [f], { autorefresh: false }))
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(names()).toEqual(['failed-f'])
    scheduler.dispose()
  })

  it('rereads a repo added by a rescan on its first refs invalidation', async () => {
    const { scheduler, reads, names, bumpRevision } = setup()
    const g = repo('rescan-g')
    const h = repo('rescan-h')
    scheduler.update(input('scope-rescan', [g]))
    reads[0].resolve()
    await settle()
    scheduler.update(input('scope-rescan', [g, h]))
    reads[1].resolve()
    await settle()
    bumpRevision(h)
    await vi.advanceTimersByTimeAsync(3000)
    expect(names()).toEqual(['rescan-g', 'rescan-h', 'rescan-h'])
    scheduler.dispose()
  })
})
