import {
  prepareQuickOpenFiles,
  type QuickOpenIndexedFile
} from '../../../../shared/quick-open/quick-open-path-search'
import { FileInventoryCapacityError } from '../../../../shared/file-listing/file-inventory-budget'
import { fileListingCancellationError } from '../../../../shared/file-listing/file-listing-cancellation'
import {
  awaitWithSignal,
  createQuickOpenInventoryCacheEntry,
  watchEventsAffectEntry,
  watchRootOverlapsEntry,
  type QuickOpenFileInventoryCacheOptions,
  type QuickOpenInventoryCacheEntry,
  type QuickOpenInventorySnapshot,
  type QuickOpenInventoryWatchEvent
} from './quick-open-file-inventory-helpers'

export {
  buildQuickOpenInventoryCacheKey,
  rankQuickOpenInventorySnapshot,
  type QuickOpenFileInventoryCacheOptions,
  type QuickOpenInventorySnapshot,
  type QuickOpenInventoryWatchEvent
} from './quick-open-file-inventory-helpers'

type CacheEntry = QuickOpenInventoryCacheEntry

const DEFAULT_MAX_ENTRIES = 8
const DEFAULT_UNWATCHED_TTL_MS = 30_000
const DEFAULT_WATCHED_SAFETY_TTL_MS = 300_000
const DEFAULT_REBUILD_DEBOUNCE_MS = 300

/** Worktree-scoped file inventory cache with watcher invalidation and debounced background rebuilds. */
export class QuickOpenFileInventoryCache {
  private readonly entries = new Map<string, CacheEntry>()
  private readonly inFlightControllers = new Set<AbortController>()
  private readonly maxEntries: number
  private readonly unwatchedTtlMs: number
  private readonly watchedSafetyTtlMs: number
  private readonly rebuildDebounceMs: number
  private readonly hasCoveringWatchRoot: (rootPath: string) => boolean
  private readonly now: () => number
  private mutationEpoch = 0
  private disposed = false

  constructor(options: QuickOpenFileInventoryCacheOptions = {}) {
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
    this.unwatchedTtlMs = options.unwatchedTtlMs ?? DEFAULT_UNWATCHED_TTL_MS
    this.watchedSafetyTtlMs = options.watchedSafetyTtlMs ?? DEFAULT_WATCHED_SAFETY_TTL_MS
    this.rebuildDebounceMs = options.rebuildDebounceMs ?? DEFAULT_REBUILD_DEBOUNCE_MS
    this.hasCoveringWatchRoot = options.hasCoveringWatchRoot ?? (() => false)
    this.now = options.now ?? (() => Date.now())
  }

  async getSnapshot(args: {
    key: string
    rootPath: string
    scan: (signal: AbortSignal) => Promise<string[]>
    signal?: AbortSignal
    requireIndexed?: boolean
  }): Promise<QuickOpenInventorySnapshot> {
    if (args.signal?.aborted || this.disposed) {
      throw fileListingCancellationError(args.signal)
    }

    let entry = this.getOrCreateEntry(args.key, args.rootPath, args.scan)
    const requiredVersion = entry.mutationVersion

    while (true) {
      if (this.disposed) {
        throw fileListingCancellationError(args.signal)
      }
      entry = this.getOrCreateEntry(args.key, args.rootPath, args.scan)
      entry.scanFn = args.scan
      this.touchEntry(entry)

      const existingPaths = entry.paths
      if (
        entry.scan === null &&
        !entry.dirty &&
        !this.isEntryExpired(entry) &&
        entry.scanStartedVersion >= requiredVersion
      ) {
        if (entry.capacityExceeded) {
          throw new FileInventoryCapacityError()
        }
        if (existingPaths !== null) {
          return {
            paths: existingPaths,
            indexedFiles: args.requireIndexed ? this.resolveIndexed(entry, existingPaths) : null
          }
        }
      }

      const scanPromise = this.startScan(entry)
      const startedVersion = entry.scanStartedVersion
      if (existingPaths !== null) {
        void scanPromise.catch(() => undefined)
      }
      entry.activeWaiters += 1
      try {
        const paths = await awaitWithSignal(scanPromise, args.signal)
        if (!this.disposed && startedVersion < requiredVersion) {
          continue
        }
        return {
          paths,
          indexedFiles: args.requireIndexed ? this.resolveIndexed(entry, paths) : null
        }
      } catch (error) {
        if (
          existingPaths !== null &&
          !this.disposed &&
          !args.signal?.aborted &&
          !(error instanceof FileInventoryCapacityError)
        ) {
          return {
            paths: existingPaths,
            indexedFiles: args.requireIndexed ? this.resolveIndexed(entry, existingPaths) : null
          }
        }
        throw error
      } finally {
        entry.activeWaiters -= 1
        if (
          entry.activeWaiters === 0 &&
          this.entries.get(entry.key) !== entry &&
          entry.scanController !== null
        ) {
          entry.scanController.abort()
        }
      }
    }
  }

  invalidateForWatchEvents(
    watchRootPath: string,
    events: readonly QuickOpenInventoryWatchEvent[]
  ): void {
    if (this.disposed || events.length === 0 || this.entries.size === 0) {
      return
    }
    for (const entry of this.entries.values()) {
      if (
        watchRootOverlapsEntry(entry.rootPath, watchRootPath) &&
        watchEventsAffectEntry(entry.rootPath, events)
      ) {
        this.markDirtyAndScheduleRebuild(entry)
      }
    }
  }

  invalidateForWatchInterruption(watchRootPath: string): void {
    if (this.disposed || this.entries.size === 0) {
      return
    }
    for (const entry of this.entries.values()) {
      if (watchRootOverlapsEntry(entry.rootPath, watchRootPath)) {
        this.markDirtyAndScheduleRebuild(entry)
      }
    }
  }

  dispose(): void {
    this.disposed = true
    for (const entry of this.entries.values()) {
      this.clearRebuildTimer(entry)
    }
    this.entries.clear()
    for (const controller of this.inFlightControllers) {
      controller.abort()
    }
    this.inFlightControllers.clear()
  }

  private getOrCreateEntry(
    key: string,
    rootPath: string,
    scanFn: (signal: AbortSignal) => Promise<string[]>
  ): CacheEntry {
    const existing = this.entries.get(key)
    if (existing) {
      return existing
    }
    const created = createQuickOpenInventoryCacheEntry(key, rootPath, scanFn, this.mutationEpoch)
    this.entries.set(key, created)
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value
      if (!oldestKey) {
        break
      }
      const oldest = this.entries.get(oldestKey)
      this.entries.delete(oldestKey)
      if (oldest) {
        this.clearRebuildTimer(oldest)
        if (oldest.scanController && oldest.activeWaiters === 0) {
          oldest.scanController.abort()
        }
      }
    }
    return created
  }

  private touchEntry(entry: CacheEntry): void {
    this.entries.delete(entry.key)
    this.entries.set(entry.key, entry)
  }

  private isEntryExpired(entry: CacheEntry): boolean {
    const ttl =
      entry.coveredByWatchAtScan && this.hasCoveringWatchRoot(entry.rootPath)
        ? this.watchedSafetyTtlMs
        : this.unwatchedTtlMs
    return this.now() - entry.completedAt >= ttl
  }

  private resolveIndexed(
    entry: CacheEntry,
    paths: readonly string[]
  ): readonly QuickOpenIndexedFile[] {
    if (!this.disposed && this.entries.get(entry.key) === entry && entry.paths === paths) {
      entry.indexedFiles ??= prepareQuickOpenFiles(paths)
      return entry.indexedFiles
    }
    return prepareQuickOpenFiles(paths)
  }

  private clearRebuildTimer(entry: CacheEntry): void {
    if (entry.rebuildTimer !== null) {
      clearTimeout(entry.rebuildTimer)
      entry.rebuildTimer = null
    }
  }

  private markDirtyAndScheduleRebuild(entry: CacheEntry): void {
    if (this.disposed) {
      return
    }
    entry.dirty = true
    entry.mutationVersion = ++this.mutationEpoch
    this.scheduleRebuildTimer(entry)
  }

  private scheduleRebuildTimer(entry: CacheEntry): void {
    this.clearRebuildTimer(entry)
    if (this.disposed || entry.capacityExceeded) {
      return
    }
    const timer = setTimeout(() => {
      entry.rebuildTimer = null
      if (this.disposed || this.entries.get(entry.key) !== entry || !entry.dirty) {
        return
      }
      void this.startScan(entry).catch(() => undefined)
    }, this.rebuildDebounceMs)
    timer.unref?.()
    entry.rebuildTimer = timer
  }

  private startScan(entry: CacheEntry): Promise<string[]> {
    if (entry.scan !== null) {
      return entry.scan
    }
    this.clearRebuildTimer(entry)
    const startedVersion = entry.mutationVersion
    const coveredAtStart = this.hasCoveringWatchRoot(entry.rootPath)
    const controller = new AbortController()
    this.inFlightControllers.add(controller)
    entry.scanController = controller
    entry.scanStartedVersion = startedVersion
    const scanPromise = entry
      .scanFn(controller.signal)
      .then((paths) => {
        this.inFlightControllers.delete(controller)
        if (entry.scan === scanPromise) {
          entry.scan = null
          entry.scanController = null
        }
        if (!this.disposed && this.entries.get(entry.key) === entry) {
          entry.paths = paths
          entry.indexedFiles = null
          entry.capacityExceeded = false
          entry.completedAt = this.now()
          entry.coveredByWatchAtScan = coveredAtStart && this.hasCoveringWatchRoot(entry.rootPath)
          if (entry.mutationVersion === startedVersion) {
            entry.dirty = false
          } else {
            this.scheduleRebuildTimer(entry)
          }
        }
        return paths
      })
      .catch((error) => {
        this.inFlightControllers.delete(controller)
        if (entry.scan === scanPromise) {
          entry.scan = null
          entry.scanController = null
        }
        if (!this.disposed && this.entries.get(entry.key) === entry) {
          if (error instanceof FileInventoryCapacityError) {
            entry.paths = null
            entry.indexedFiles = null
            entry.capacityExceeded = true
            entry.completedAt = this.now()
            entry.coveredByWatchAtScan = coveredAtStart && this.hasCoveringWatchRoot(entry.rootPath)
            if (entry.mutationVersion === startedVersion) {
              entry.dirty = false
            }
          } else if (entry.paths === null) {
            this.entries.delete(entry.key)
          } else {
            entry.dirty = true
          }
        }
        throw error
      })
    entry.scan = scanPromise
    return scanPromise
  }
}
