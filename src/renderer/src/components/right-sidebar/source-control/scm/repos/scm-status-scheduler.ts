import { scmReadAttempted, trackScmRead } from './scm-read-attempts'
import { ScmReadLanes, type ScmLaneRead, type ScmReadTier } from './scm-read-lanes'
import { ScmRefsQueue } from './scm-refs-queue'
import { ScmSerialPass, type ScmPassMode, type ScmSerialPassOptions } from './scm-serial-pass'
import type { ScmRepo } from './scm-repo-types'
import {
  scmRepoIdentity,
  type ScmSchedulerInput,
  type ScmStatusSchedulerDeps
} from './scm-status-types'

const FILE_EVENT_DEBOUNCE_MS = 500
type ScmPassCadence = Pick<ScmSerialPassOptions, 'intervalMs' | 'history'>
const STATUS_CADENCE: ScmPassCadence = { intervalMs: 60_000, history: new Map() }
const REFS_CADENCE: ScmPassCadence = { intervalMs: 180_000, history: new Map() }

/**
 * Status and refs reads for every listed repository (one read per repo at a time, ScmReadLanes):
 * - selected scanned repos poll every 15 s and follow file events;
 * - the rest share one serial pass every 60 s; without git.autorefresh, scanned repos get one read;
 * - refs are sampled serially every 180 s so a terminal fetch still reloads branch views;
 * - selected project-group members belong to their mounted observer (ScmOwnerStatusObservers);
 * - huge repos skip polling and read on events and manual refresh only.
 * Nothing starts unless the panel and the window are visible; requests made meanwhile stay pending.
 */
export class ScmStatusScheduler {
  private readonly deps: ScmStatusSchedulerDeps
  private scopeKey: string | null = null
  private repos = new Map<string, ScmRepo>()
  private identities = new Map<string, string>()
  private selected = new Set<string>()
  private autorefresh = false
  private panelVisible = false
  private active = false
  private disposed = false
  private generation = 0
  private controller = new AbortController()
  private readonly refsQueue: ScmRefsQueue
  private readonly lanes: ScmReadLanes
  private readonly statusPass: ScmSerialPass
  private readonly refsPass: ScmSerialPass
  private readonly stopWindow: () => void

  constructor(deps: ScmStatusSchedulerDeps) {
    this.deps = deps
    this.lanes = new ScmReadLanes({
      isActive: () => this.active,
      read: (key, tier) => this.read(key, tier),
      polls: (key) => this.pollsSelected(key),
      now: deps.now,
      pollSlowdown: deps.pollSlowdown
    })
    this.refsQueue = new ScmRefsQueue({
      repo: (key) => this.repos.get(key),
      eligible: (repo) => this.refsEligible(repo) && deps.isReachable(repo),
      revision: deps.refsRevision,
      identity: (key) => this.identities.get(key),
      signal: () => this.controller.signal,
      sampleRefs: deps.sampleRefs,
      ownerRefsMoved: (worktreeId) => this.ownerRefsMoved(worktreeId)
    })
    const pass = (cadence: ScmPassCadence, run: ScmSerialPassOptions['run']): ScmSerialPass =>
      new ScmSerialPass({
        ...cadence,
        run,
        scopeKey: () => this.scopeKey,
        isActive: () => this.active,
        generation: () => this.generation,
        now: deps.now,
        pollSlowdown: deps.pollSlowdown
      })
    this.statusPass = pass(STATUS_CADENCE, (mode, current) => this.runStatusPass(mode, current))
    this.refsPass = pass(REFS_CADENCE, (mode, current) =>
      this.refsQueue.run(mode === 'full' ? this.repos.values() : [], current)
    )
    this.stopWindow = deps.subscribeWindow(
      () => this.syncActive(),
      () => this.retime()
    )
  }

  update(input: ScmSchedulerInput): void {
    if (this.disposed) {
      return
    }
    const sameScope = input.scopeKey === this.scopeKey
    if (!sameScope) {
      this.reset()
      this.scopeKey = input.scopeKey
    }
    const previousIdentities = sameScope ? this.identities : new Map<string, string>()
    const previousSelected = sameScope ? this.selected : new Set<string>()
    this.repos = new Map(input.repos.map((repo) => [repo.key, repo]))
    this.identities = new Map(input.repos.map((repo) => [repo.key, scmRepoIdentity(repo)]))
    this.selected = new Set(input.selectedKeys)
    this.autorefresh = input.autorefresh
    this.panelVisible = input.panelVisible
    this.lanes.retainOnly(new Set(this.repos.keys()))
    this.lanes.forgetOnce(this.selected)
    let unread = false
    for (const repo of input.repos) {
      this.refsQueue.register(repo)
      const previousIdentity = previousIdentities.get(repo.key)
      const moved = previousIdentity !== undefined && previousIdentity !== scmRepoIdentity(repo)
      if (moved && repo.origin !== 'workspace') {
        // Another transport now answers for this row; the old reads no longer apply.
        this.lanes.request(repo.key, 'status')
      } else if (this.selected.has(repo.key) && !previousSelected.has(repo.key)) {
        this.requestSelectedRead(repo)
      }
      if (previousIdentity === undefined || moved) {
        unread = true
        if (this.refsEligible(repo)) {
          this.refsQueue.add(repo.key)
        }
      }
    }
    if (!this.syncActive()) {
      this.lanes.syncPolls(this.selected)
      if (unread) {
        this.statusPass.kick('missing')
        this.refsPass.kick('missing')
      }
    }
  }

  /** Working-tree edits mapped to scanned repo paths; selected repos follow them. */
  filesChanged(relativePaths: ReadonlySet<string>): void {
    for (const repo of this.repos.values()) {
      if (
        repo.nested &&
        (repo.nested.refreshSettings?.autorefresh ?? this.autorefresh) &&
        relativePaths.has(repo.nested.relativePath) &&
        this.selected.has(repo.key) &&
        this.delegate(repo) === null
      ) {
        this.lanes.request(repo.key, 'status', FILE_EVENT_DEBOUNCE_MS)
      }
    }
  }

  /** Refs invalidation published by autofetch, actions or an outside move seen by a read. */
  refsChanged(): void {
    this.rereadWhere((repo) => this.refsQueue.revisionChanged(repo))
    this.refsPass.kick('missing')
  }

  /** Autofetch moved a project-group member's refs; members publish no refs invalidation. */
  ownerRefsMoved(worktreeId: string): void {
    this.rereadWhere((repo) => repo.worktreeId === worktreeId)
  }

  /** Selected repos read now, the rest through the serial pass. */
  hostRegained(matches: (repo: ScmRepo) => boolean, observersAlreadyResume = false): void {
    this.rereadWhere((repo) => matches(repo) && (!observersAlreadyResume || !this.delegate(repo)))
  }

  /** Manual refresh; resolves after a read that started after this call. */
  refresh(key: string): Promise<void> {
    const repo = this.repos.get(key)
    if (!repo || this.disposed) {
      return Promise.resolve()
    }
    const delegate = this.delegate(repo)
    return delegate ? (this.active ? delegate() : Promise.resolve()) : this.lanes.refresh(key)
  }

  /** Re-reads every listed repo after an explicit Rescan: selected now, the rest serially with interactive priority. */
  refreshAll(): void {
    if (!this.disposed) {
      this.rereadWhere(() => true, 'interactive', 'interactive')
    }
  }

  dispose(): void {
    this.disposed = true
    this.reset()
    this.stopWindow()
  }

  private syncActive(): boolean {
    const active = !this.disposed && this.panelVisible && this.deps.windowVisible()
    if (active === this.active) {
      return false
    }
    this.active = active
    if (active) {
      this.resume()
    } else {
      this.newGeneration()
      this.lanes.pause()
      this.statusPass.stop()
      this.refsPass.stop()
    }
    return true
  }

  private newGeneration(): void {
    this.generation += 1
    this.controller.abort()
    this.controller = new AbortController()
  }

  private resume(): void {
    for (const key of this.selected) {
      const repo = this.repos.get(key)
      // Polling repos catch up on reveal, like the worktree observer; the per-repo gap applies.
      if (repo) {
        this.requestSelectedRead(repo)
      }
    }
    this.lanes.resume()
    this.lanes.syncPolls(this.selected)
    this.statusPass.start()
    this.refsPass.start()
  }

  private retime(): void {
    if (this.active) {
      this.lanes.syncPolls(this.selected)
      this.statusPass.retime()
      this.refsPass.retime()
    }
  }

  private reset(): void {
    this.newGeneration()
    this.active = false
    this.lanes.retainOnly(new Set())
    this.statusPass.clear()
    this.refsPass.clear()
    this.lanes.forgetOnce(new Set())
    this.refsQueue.clear()
  }

  private delegate(repo: ScmRepo): (() => Promise<void>) | null {
    return repo.origin === 'owner' && this.selected.has(repo.key)
      ? this.deps.ownerRefresh(repo.key)
      : null
  }

  /** Whether the repo's own status polls; scanned repos follow git.autorefresh. */
  private polls(repo: ScmRepo): boolean {
    return (
      repo.nested?.refreshSettings?.autorefresh ?? (repo.origin === 'owner' || this.autorefresh)
    )
  }

  private pollsSelected(key: string): boolean {
    const repo = this.repos.get(key)
    return (
      repo?.origin === 'nested' &&
      this.selected.has(key) &&
      this.polls(repo) &&
      !this.deps.isHuge(repo)
    )
  }

  private refsEligible(repo: ScmRepo): boolean {
    return repo.origin === 'workspace' || this.polls(repo)
  }

  private requestSelectedRead(repo: ScmRepo): void {
    if (repo.origin === 'workspace' || this.delegate(repo)) {
      return
    }
    // Without polling, one read per selection; a failed one waits for reselection or a refresh.
    if (this.pollsSelected(repo.key)) {
      this.lanes.request(repo.key, 'status')
    } else {
      this.lanes.requestOnce(repo.key)
    }
  }

  /** Re-reads matching repos after an outside change: selected now, the rest via the serial pass. */
  private rereadWhere(
    matches: (repo: ScmRepo) => boolean,
    selectedTier: ScmReadTier = 'status',
    unselectedTier: ScmReadTier = 'background'
  ): void {
    let unselected = false
    for (const repo of this.repos.values()) {
      if (!matches(repo) || repo.origin === 'workspace') {
        continue
      }
      const delegate = this.delegate(repo)
      if (delegate) {
        if (this.active) {
          void delegate()
        }
      } else if (this.selected.has(repo.key)) {
        this.lanes.request(repo.key, selectedTier)
      } else {
        this.lanes.markPending(repo.key, unselectedTier)
        unselected = true
      }
    }
    if (unselected) {
      this.statusPass.kick('missing')
    }
  }

  private read(key: string, tier: ScmReadTier): ScmLaneRead | null {
    const repo = this.repos.get(key)
    if (!repo || !this.deps.isReachable(repo)) {
      // Host contact regained asks again.
      return null
    }
    const { generation } = this
    const identity = scmRepoIdentity(repo)
    const { signal } = this.controller
    const shouldApply = (): boolean =>
      !signal.aborted &&
      this.generation === generation &&
      this.active &&
      this.identities.get(key) === identity
    const delegate = this.delegate(repo)
    const work = delegate ? delegate() : this.deps.readStatus(repo, { tier, signal, shouldApply })
    return trackScmRead(work, identity, signal)
  }

  private wantsPassRead(repo: ScmRepo, mode: ScmPassMode): boolean {
    return (
      repo.origin !== 'workspace' &&
      !this.selected.has(repo.key) &&
      this.deps.isReachable(repo) &&
      (this.lanes.hasPending(repo.key) ||
        (!scmReadAttempted(scmRepoIdentity(repo)) && !this.deps.hasStatus(repo)) ||
        (mode === 'full' && this.polls(repo) && !this.deps.isHuge(repo)))
    )
  }

  private async runStatusPass(mode: ScmPassMode, current: () => boolean): Promise<boolean> {
    for (const key of this.repos.keys()) {
      if (!current()) {
        return false
      }
      const repo = this.repos.get(key)
      if (repo && this.wantsPassRead(repo, mode)) {
        await this.lanes.readAndWait(key, 'background')
      }
    }
    return true
  }
}
