export type ScmPassMode = 'full' | 'missing'

function mergePass(current: ScmPassMode | null, next: ScmPassMode): ScmPassMode {
  return current === 'full' || next === 'full' ? 'full' : 'missing'
}

export type ScmSerialPassOptions = {
  intervalMs: number
  /** Last completed full pass per scope; module state, so a remounted panel keeps the cadence. */
  history: Map<string, number>
  scopeKey: () => string | null
  isActive: () => boolean
  generation: () => number
  now: () => number
  pollSlowdown: () => number
  /** One pass, item by item; false when `current()` turned false and it stopped early. */
  run: (mode: ScmPassMode, current: () => boolean) => Promise<boolean>
}

/**
 * A serial background pass on a fixed cadence: `full` revisits everything, `missing` only what
 * is marked. A pass cut short (hidden window, closed panel, new scope) runs again on resume.
 */
export class ScmSerialPass {
  private readonly options: ScmSerialPassOptions
  private queued: ScmPassMode | null = null
  private running = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private timerAt = Infinity

  constructor(options: ScmSerialPassOptions) {
    this.options = options
  }

  kick(mode: ScmPassMode): void {
    this.queued = mergePass(this.queued, mode)
    if (this.options.isActive() && !this.running) {
      void this.loop()
    }
  }

  /** Becoming visible: a full pass only when the last one is a cadence old; else fill gaps and wait. */
  start(): void {
    const last = this.lastFull()
    const intervalMs = this.options.intervalMs * this.options.pollSlowdown()
    if (last === undefined || this.options.now() - last >= intervalMs) {
      this.kick('full')
      return
    }
    this.kick('missing')
    this.arm(last + intervalMs)
  }

  /** Paused: the queued mode stays for resume. */
  stop(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
      this.timerAt = Infinity
    }
  }

  clear(): void {
    this.stop()
    this.queued = null
  }

  /** Focus returned: the unfocused cadence was stretched, so an overdue pass may move earlier. */
  retime(): void {
    const last = this.lastFull()
    if (this.timer !== null && last !== undefined) {
      this.arm(last + this.options.intervalMs)
    }
  }

  private lastFull(): number | undefined {
    const scopeKey = this.options.scopeKey()
    return scopeKey === null ? undefined : this.options.history.get(scopeKey)
  }

  private arm(at: number): void {
    if (!this.options.isActive() || (this.timer !== null && at >= this.timerAt)) {
      return
    }
    this.stop()
    this.timerAt = at
    this.timer = setTimeout(
      () => {
        this.timer = null
        this.timerAt = Infinity
        this.kick('full')
      },
      Math.max(0, at - this.options.now())
    )
  }

  private async loop(): Promise<void> {
    this.running = true
    while (this.queued !== null && this.options.isActive()) {
      const mode = this.queued
      this.queued = null
      const generation = this.options.generation()
      const current = (): boolean =>
        generation === this.options.generation() && this.options.isActive()
      const completed = await this.options.run(mode, current).catch(() => true)
      if (!completed || !current()) {
        this.queued = mergePass(this.queued, mode)
        continue
      }
      const scopeKey = this.options.scopeKey()
      if (mode === 'full' && scopeKey !== null) {
        const now = this.options.now()
        this.options.history.set(scopeKey, now)
        this.stop()
        this.arm(now + this.options.intervalMs * this.options.pollSlowdown())
      }
    }
    this.running = false
  }
}
