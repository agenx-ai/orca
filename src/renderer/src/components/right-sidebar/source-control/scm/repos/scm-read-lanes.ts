import { slowTaskRequiredIdleMs } from '@/lib/source-control/refresh/coalesced-poll-runner'

export type ScmReadTier = 'interactive' | 'status' | 'background'

export const SCM_SELECTED_POLL_MS = 15_000
const MIN_GAP_MS = 3000
const MAX_BACKOFF_MS = 5 * 60_000
// Matches the worktree observer: change signals behind another app wait far longer than polls.
const UNFOCUSED_SIGNAL_SCALE = 20

const TIER_RANK: Record<ScmReadTier, number> = { background: 0, status: 1, interactive: 2 }

function higherTier(current: ScmReadTier | null, next: ScmReadTier): ScmReadTier {
  return current !== null && TIER_RANK[current] >= TIER_RANK[next] ? current : next
}

/** `keepOnPause`: a manual refresh waits through a pause for the read after it; pass reads do not. */
type Waiter = { resolve: () => void; keepOnPause: boolean }

export type ScmLaneRead = { done: Promise<void>; aborted: () => boolean }

export type ScmLaneHost = {
  /** Panel and window visible; nothing starts otherwise. */
  isActive: () => boolean
  /** One read of the repo now listed under `key`; null when it cannot be read (gone, unreachable). */
  read: (key: string, tier: ScmReadTier) => ScmLaneRead | null
  /** Whether `key` polls on the selected-repo cadence. */
  polls: (key: string) => boolean
  now: () => number
  pollSlowdown: () => number
}

type Lane = {
  key: string
  running: boolean
  runningFromPass: boolean
  pendingTier: ScmReadTier | null
  passPendingTier: ScmReadTier | null
  waiters: Waiter[]
  // Serial passes waiting for the running read instead of asking for another.
  joiners: (() => void)[]
  timer: ReturnType<typeof setTimeout> | null
  timerAt: number
  pollTimer: ReturnType<typeof setTimeout> | null
  pollAt: number
  lastEndedAt: number
  lastDurationMs: number
}

function settle(waiters: readonly Waiter[], all: boolean): Waiter[] {
  const kept: Waiter[] = []
  for (const waiter of waiters) {
    if (all || !waiter.keepOnPause) {
      waiter.resolve()
    } else {
      kept.push(waiter)
    }
  }
  return kept
}

/**
 * One read per repo at a time. A request during a read marks one more read after it, at the highest
 * tier asked for; automatic reads keep a 3 s gap per repo (longer after slow reads or while the
 * window is unfocused); requests while paused stay pending until resume.
 */
export class ScmReadLanes {
  private readonly lanes = new Map<string, Lane>()
  private readonly once = new Set<string>()
  private readonly host: ScmLaneHost

  constructor(host: ScmLaneHost) {
    this.host = host
  }

  request(key: string, tier: ScmReadTier, debounceMs = 0): void {
    this.enqueue(key, tier, debounceMs, null)
  }

  /** A status read unless `key` already had one since forgetOnce last dropped it. */
  requestOnce(key: string): void {
    if (!this.once.has(key)) {
      this.once.add(key)
      this.request(key, 'status')
    }
  }

  forgetOnce(keep: ReadonlySet<string>): void {
    for (const key of this.once) {
      if (!keep.has(key)) {
        this.once.delete(key)
      }
    }
  }

  /** Resolves after a read that started after this call. */
  refresh(key: string): Promise<void> {
    return new Promise((resolve) =>
      this.enqueue(key, 'interactive', 0, { resolve, keepOnPause: true })
    )
  }

  /** A serial pass's read (or the one already running); resolves early when paused. */
  readAndWait(key: string, tier: ScmReadTier): Promise<void> {
    const running = this.lanes.get(key)
    if (running?.running) {
      return new Promise((resolve) => running.joiners.push(resolve))
    }
    return new Promise((resolve) =>
      this.enqueue(key, tier, 0, { resolve, keepOnPause: false }, true)
    )
  }

  /** Marks a read for the next serial pass, or promotes one still waiting on its cooldown timer. */
  markPending(key: string, tier: ScmReadTier): void {
    const lane = this.lane(key)
    if (!lane.running && lane.pendingTier !== null) {
      lane.pendingTier = higherTier(lane.pendingTier, tier)
      this.schedule(lane, 0)
      return
    }
    lane.passPendingTier = higherTier(lane.passPendingTier, tier)
  }

  hasPending(key: string): boolean {
    const lane = this.lanes.get(key)
    return (lane?.pendingTier ?? null) !== null || (lane?.passPendingTier ?? null) !== null
  }

  pause(): void {
    for (const lane of this.lanes.values()) {
      this.clearTimers(lane)
      if (!lane.running) {
        lane.waiters = settle(lane.waiters, false)
        if (lane.runningFromPass && lane.waiters.length === 0 && lane.pendingTier !== null) {
          lane.passPendingTier = higherTier(lane.passPendingTier, lane.pendingTier)
          lane.pendingTier = null
          lane.runningFromPass = false
        }
      }
    }
  }

  resume(): void {
    for (const lane of this.lanes.values()) {
      this.schedule(lane, 0)
    }
  }

  /** Re-derives poll timers (selection, settings or focus changed); timers only move earlier. */
  syncPolls(keys: Iterable<string>): void {
    for (const key of keys) {
      if (this.host.polls(key)) {
        this.lane(key)
      }
    }
    for (const lane of this.lanes.values()) {
      this.schedulePoll(lane)
    }
  }

  retainOnly(keys: ReadonlySet<string>): void {
    for (const [key, lane] of this.lanes) {
      if (!keys.has(key)) {
        this.clearTimers(lane)
        settle(lane.waiters, true)
        for (const resolve of lane.joiners.splice(0)) {
          resolve()
        }
        this.lanes.delete(key)
      }
    }
  }

  private lane(key: string): Lane {
    let lane = this.lanes.get(key)
    if (!lane) {
      lane = {
        key,
        running: false,
        runningFromPass: false,
        pendingTier: null,
        passPendingTier: null,
        waiters: [],
        joiners: [],
        timer: null,
        timerAt: Infinity,
        pollTimer: null,
        pollAt: Infinity,
        lastEndedAt: -Infinity,
        lastDurationMs: 0
      }
      this.lanes.set(key, lane)
    }
    return lane
  }

  private enqueue(
    key: string,
    tier: ScmReadTier,
    debounceMs: number,
    waiter: Waiter | null,
    fromPass = false
  ): void {
    const lane = this.lane(key)
    const effectiveTier = higherTier(lane.passPendingTier, tier)
    lane.passPendingTier = null
    lane.pendingTier = higherTier(lane.pendingTier, effectiveTier)
    if (!fromPass) {
      lane.runningFromPass = false
    } else if (!lane.running && lane.waiters.length === 0) {
      lane.runningFromPass = true
    }
    if (waiter) {
      lane.waiters.push(waiter)
    }
    this.schedule(lane, debounceMs)
  }

  private clearTimers(lane: Lane): void {
    this.clearPendingTimer(lane)
    this.clearPollTimer(lane)
  }

  private clearPendingTimer(lane: Lane): void {
    clearTimeout(lane.timer ?? undefined)
    lane.timer = null
    lane.timerAt = Infinity
  }

  private clearPollTimer(lane: Lane): void {
    clearTimeout(lane.pollTimer ?? undefined)
    lane.pollTimer = null
    lane.pollAt = Infinity
  }

  private schedule(lane: Lane, debounceMs: number): void {
    if (!this.host.isActive() || lane.running || lane.pendingTier === null) {
      return
    }
    const now = this.host.now()
    const scale = this.host.pollSlowdown() === 1 ? 1 : UNFOCUSED_SIGNAL_SCALE
    const gapMs = slowTaskRequiredIdleMs(lane.lastDurationMs, 1, MIN_GAP_MS * scale, MAX_BACKOFF_MS)
    const at = Math.max(
      now + debounceMs,
      lane.pendingTier === 'interactive' ? now : lane.lastEndedAt + gapMs
    )
    if (at <= now) {
      this.start(lane)
      return
    }
    // Earlier requests may pull a scheduled read forward; later ones never delay it.
    if (lane.timer !== null && at >= lane.timerAt) {
      return
    }
    clearTimeout(lane.timer ?? undefined)
    lane.timerAt = at
    lane.timer = setTimeout(() => {
      lane.timer = null
      lane.timerAt = Infinity
      this.start(lane)
    }, at - now)
  }

  private schedulePoll(lane: Lane): void {
    if (!this.host.isActive() || !this.host.polls(lane.key)) {
      this.clearPollTimer(lane)
      return
    }
    if (lane.running) {
      return
    }
    const now = this.host.now()
    const interval = Math.max(
      SCM_SELECTED_POLL_MS * this.host.pollSlowdown(),
      slowTaskRequiredIdleMs(lane.lastDurationMs, 1, 0, MAX_BACKOFF_MS)
    )
    const at = Number.isFinite(lane.lastEndedAt) ? lane.lastEndedAt + interval : now + interval
    if (lane.pollTimer !== null && at >= lane.pollAt) {
      return
    }
    clearTimeout(lane.pollTimer ?? undefined)
    lane.pollAt = at
    lane.pollTimer = setTimeout(
      () => {
        lane.pollTimer = null
        lane.pollAt = Infinity
        this.request(lane.key, 'status')
      },
      Math.max(0, at - now)
    )
  }

  private start(lane: Lane): void {
    this.clearPendingTimer(lane)
    const tier = lane.pendingTier
    if (!this.host.isActive() || tier === null) {
      return
    }
    const waiters = lane.waiters
    lane.waiters = []
    lane.pendingTier = null
    const read = this.host.read(lane.key, tier)
    if (!read) {
      settle(waiters, true)
      return
    }
    lane.running = true
    const startedAt = this.host.now()
    void read.done.then(() => this.finish(lane, read, tier, startedAt, waiters))
  }

  private finish(
    lane: Lane,
    read: ScmLaneRead,
    tier: ScmReadTier,
    startedAt: number,
    waiters: Waiter[]
  ): void {
    const aborted = read.aborted()
    const fromPass = lane.runningFromPass
    lane.running = false
    lane.runningFromPass = false
    for (const resolve of lane.joiners.splice(0)) {
      resolve()
    }
    lane.lastEndedAt = this.host.now()
    lane.lastDurationMs = aborted ? 0 : lane.lastEndedAt - startedAt
    if (this.lanes.get(lane.key) !== lane) {
      settle(waiters, true)
      return
    }
    if (aborted) {
      // Hidden or rescoped mid-read: read again once visible; manual refreshes wait for that read.
      lane.waiters = [...settle(waiters, false), ...lane.waiters]
      if (fromPass && lane.waiters.length === 0 && lane.pendingTier === null) {
        lane.passPendingTier = higherTier(lane.passPendingTier, tier)
      } else {
        lane.pendingTier = higherTier(lane.pendingTier, tier)
        this.schedule(lane, 0)
        this.schedulePoll(lane)
      }
      return
    }
    settle(waiters, true)
    this.schedule(lane, 0)
    this.schedulePoll(lane)
  }
}
