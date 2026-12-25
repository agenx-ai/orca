import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScmRepo } from './scm-repo-types'
import { ScmStatusScheduler } from './scm-status-scheduler'
import type { ScmReadRequest, ScmSchedulerInput } from './scm-status-types'

function repo(
  name: string,
  refreshSettings?: NonNullable<ScmRepo['nested']>['refreshSettings']
): ScmRepo {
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
    nested: { relativePath: name, displayName: name, depth: 1, branch: 'main', refreshSettings },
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

function setup(options: { pollSlowdown?: () => number; isHuge?: (repo: ScmRepo) => boolean } = {}) {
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
    isHuge: options.isHuge ?? (() => false),
    hasStatus: () => false,
    refsRevision: (worktreeId) => revisions.get(worktreeId) ?? 0,
    windowVisible: () => visible,
    pollSlowdown: options.pollSlowdown ?? (() => 1),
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

  it('refreshes selected repos according to their verified settings and leaves manual reads enabled', async () => {
    const { scheduler, reads, names } = setup()
    const inherit = repo('legacy-settings')
    const off = repo('scoped-off', { autorefresh: false, autofetch: false, autofetchPeriod: 180 })
    const on = repo('scoped-on', { autorefresh: true, autofetch: false, autofetchPeriod: 180 })
    const repos = [inherit, off, on]
    const selectedKeys = repos.map(({ key }) => key)
    scheduler.update(input('scope-per-repo', repos, { selectedKeys }))
    reads.forEach((read) => read.resolve())
    await settle()

    scheduler.filesChanged(new Set(repos.map(({ name }) => name)))
    await vi.advanceTimersByTimeAsync(3000)
    expect(names().slice(3)).toEqual(['legacy-settings', 'scoped-on'])
    reads[3].resolve()
    reads[4].resolve()
    await settle()

    scheduler.update(input('scope-per-repo', repos, { selectedKeys, autorefresh: false }))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(names().slice(5)).toEqual(['scoped-on'])
    const refreshed = scheduler.refresh(off.key)
    expect(reads[6]).toMatchObject({ name: 'scoped-off', tier: 'interactive' })
    reads[5].resolve()
    reads[6].resolve()
    await refreshed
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

  it('refreshAll immediately rereads selected and unselected repos without waiting for the 60s cadence or unfocused gap', async () => {
    const { scheduler, reads, names } = setup({ pollSlowdown: () => 4 })
    const a = repo('rescan-all-a')
    const b = repo('rescan-all-b')
    scheduler.update(input('scope-rescan-all', [a, b], { selectedKeys: [a.key] }))
    // Initial reads: selected a + unselected b
    reads[0].resolve()
    reads[1].resolve()
    await settle()
    expect(names()).toEqual(['rescan-all-a', 'rescan-all-b'])

    // Rescan with unchanged repo identities: update alone would wait 60s; refreshAll reads immediately at interactive tier.
    scheduler.update(input('scope-rescan-all', [a, b], { selectedKeys: [a.key] }))
    scheduler.refreshAll()
    await settle()
    expect(reads.slice(2).map((read) => [read.name, read.tier])).toEqual([
      ['rescan-all-a', 'interactive'],
      ['rescan-all-b', 'interactive']
    ])
    reads[2].resolve()
    reads[3].resolve()
    await settle()
    scheduler.dispose()
  })

  it('refreshAll schedules a follow-up interactive read when an unselected repo already has an in-flight read', async () => {
    const { scheduler, reads } = setup()
    const a = repo('inflight-a')
    const b = repo('inflight-b')
    scheduler.update(input('scope-rescan-inflight', [a, b], { selectedKeys: [a.key] }))
    // Both a (selected) and b (unselected pass) have started and are still in flight.
    expect(reads.map((read) => read.name)).toEqual(['inflight-a', 'inflight-b'])

    scheduler.refreshAll()
    // Finish the stale pre-rescan reads.
    reads[0].resolve()
    reads[1].resolve()
    await settle()

    // Both repos immediately start fresh post-rescan interactive reads.
    expect(reads.slice(2).map((read) => [read.name, read.tier])).toEqual([
      ['inflight-a', 'interactive'],
      ['inflight-b', 'interactive']
    ])
    scheduler.dispose()
  })

  it('refreshAll still rereads repos when autorefresh is off or a repo is huge', async () => {
    const a = repo('huge-a')
    const b = repo('huge-b')
    const { scheduler, reads } = setup({ isHuge: (target) => target.key === b.key })
    scheduler.update(
      input('scope-rescan-huge', [a, b], { selectedKeys: [a.key], autorefresh: false })
    )
    reads[0].resolve()
    reads[1].resolve()
    await settle()

    scheduler.refreshAll()
    await settle()
    expect(reads.slice(2).map((read) => [read.name, read.tier])).toEqual([
      ['huge-a', 'interactive'],
      ['huge-b', 'interactive']
    ])
    scheduler.dispose()
  })

  it('keeps unselected repos serialized via the status pass when refreshAll completes while the window is hidden', async () => {
    const { scheduler, reads, setVisible } = setup()
    const a = repo('hidden-a')
    const b = repo('hidden-b')
    const c = repo('hidden-c')
    scheduler.update(input('scope-rescan-hidden', [a, b, c], { selectedKeys: [a.key] }))
    // Finish initial reads (a selected, then b and c serially).
    reads[0].resolve()
    reads[1].resolve()
    await settle()
    reads[2].resolve()
    await settle()
    expect(reads.map((read) => read.name)).toEqual(['hidden-a', 'hidden-b', 'hidden-c'])

    // Window hides; Rescan finishes while hidden.
    setVisible(false)
    scheduler.refreshAll()
    await settle()
    expect(reads).toHaveLength(3)

    // Window becomes visible: selected a starts immediately, and ONLY the first unselected repo b starts via serial pass.
    setVisible(true)
    await settle()
    expect(reads.slice(3).map((read) => [read.name, read.tier])).toEqual([
      ['hidden-a', 'interactive'],
      ['hidden-b', 'interactive']
    ])

    // c starts only after b finishes.
    reads[4].resolve()
    await settle()
    expect(reads.slice(3).map((read) => [read.name, read.tier])).toEqual([
      ['hidden-a', 'interactive'],
      ['hidden-b', 'interactive'],
      ['hidden-c', 'interactive']
    ])
    reads[3].resolve()
    reads[5].resolve()
    await settle()
    scheduler.dispose()
  })

  it('promotes a cooldown-waiting serial pass read immediately to interactive on refreshAll without blocking later repos', async () => {
    const { scheduler, reads, bumpRevision } = setup({ pollSlowdown: () => 20 })
    const a = repo('cool-a')
    const b = repo('cool-b')
    const c = repo('cool-c')
    scheduler.update(input('scope-rescan-cooldown', [a, b, c], { selectedKeys: [a.key] }))
    reads[0].resolve()
    reads[1].resolve()
    await settle()
    reads[2].resolve()
    await settle()
    expect(reads).toHaveLength(3)

    // Queue background pass reads while unfocused (60s cooldown): b is now sitting on its cooldown timer, not started yet.
    bumpRevision(b)
    bumpRevision(c)
    await settle()
    expect(reads).toHaveLength(3)

    // Explicit Rescan promotes b's waiting pass read to interactive immediately (no 60s wait, no stale background read).
    scheduler.refreshAll()
    await settle()
    expect(reads.slice(3).map((read) => [read.name, read.tier])).toEqual([
      ['cool-a', 'interactive'],
      ['cool-b', 'interactive']
    ])

    // Once b finishes, c runs at interactive and b is not reread a second time.
    reads[4].resolve()
    await settle()
    expect(reads.slice(3).map((read) => [read.name, read.tier])).toEqual([
      ['cool-a', 'interactive'],
      ['cool-b', 'interactive'],
      ['cool-c', 'interactive']
    ])
    reads[3].resolve()
    reads[5].resolve()
    await settle()
    expect(reads).toHaveLength(6)
    scheduler.dispose()
  })

  it('re-schedules an aborted selected interactive read when the window already became visible before abort settled', async () => {
    const { scheduler, reads, setVisible } = setup()
    const a = repo('reopen-a')
    scheduler.update(
      input('scope-rescan-reopen', [a], { selectedKeys: [a.key], autorefresh: false })
    )
    reads[0].resolve()
    await settle()

    // Rescan starts an interactive read on selected repo a.
    scheduler.refreshAll()
    await settle()
    expect(reads.slice(1).map((read) => [read.name, read.tier])).toEqual([
      ['reopen-a', 'interactive']
    ])

    // Window hides (aborting the in-flight read) and becomes visible again before the aborted promise settles.
    setVisible(false)
    expect(reads[1].request.signal.aborted).toBe(true)
    setVisible(true)
    await settle()
    expect(reads).toHaveLength(2)

    // Settling the aborted read while already visible immediately launches the replacement interactive read.
    reads[1].resolve()
    await settle()
    expect(reads.slice(2).map((read) => [read.name, read.tier])).toEqual([
      ['reopen-a', 'interactive']
    ])
    reads[2].resolve()
    await settle()
    scheduler.dispose()
  })

  it('uses the root autorefresh setting for legacy rows without per-repo settings and keeps manual refresh available', async () => {
    const on = setup()
    const legacyOn = repo('legacy-on')
    on.scheduler.update(input('scope-legacy-on', [legacyOn], { selectedKeys: [legacyOn.key] }))
    on.reads[0].resolve()
    await settle()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(on.names()).toEqual(['legacy-on', 'legacy-on'])
    expect(on.reads[1].tier).toBe('status')
    on.reads[1].resolve()
    await settle()
    on.scheduler.dispose()

    const off = setup()
    const legacyOff = repo('legacy-off')
    off.scheduler.update(
      input('scope-legacy-off', [legacyOff], {
        selectedKeys: [legacyOff.key],
        autorefresh: false
      })
    )
    off.reads[0].resolve()
    await settle()
    await vi.advanceTimersByTimeAsync(75_000)
    off.scheduler.filesChanged(new Set(['legacy-off']))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(off.names()).toEqual(['legacy-off'])

    const refreshed = off.scheduler.refresh(legacyOff.key)
    expect(off.reads[1]).toMatchObject({ name: 'legacy-off', tier: 'interactive' })
    off.reads[1].resolve()
    await refreshed
    off.scheduler.dispose()
  })
})
