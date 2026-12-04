import {
  prepareQuickOpenFiles,
  type QuickOpenIndexedFile
} from '../../../../shared/quick-open/quick-open-path-search'
import {
  estimateFileInventoryPathsBytes,
  FileInventoryCapacityError
} from '../../../../shared/file-listing/file-inventory-budget'
import { fileListingCancellationError } from '../../../../shared/file-listing/file-listing-cancellation'
import {
  DEFAULT_QUICK_OPEN_INVENTORY_MAX_TOTAL_BYTES,
  estimateQuickOpenIndexedFilesBytes,
  QuickOpenColdScanGate
} from './quick-open-cold-scan-gate'
import {
  awaitWithSignal,
  watchEventsAffectEntry,
  watchRootOverlapsEntry,
  type QuickOpenFileInventoryCacheOptions,
  type QuickOpenInventoryCacheEntry,
  type QuickOpenInventorySnapshot,
  type QuickOpenInventoryWatchEvent
} from './quick-open-file-inventory-helpers'
import {
  clearInventoryRebuildTimer,
  QuickOpenInventoryLruStore
} from './quick-open-inventory-lru-store'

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

/** Worktree-scoped file inventory cache with watcher invalidation, memory-bounded LRU, and cold-scan limiting. */
export class QuickOpenFileInventoryCache {
  private readonly store: QuickOpenInventoryLruStore
  private readonly inFlightControllers = new Set<AbortController>()
  private readonly coldScanGate: QuickOpenColdScanGate
  private readonly unwatchedTtlMs: number
  private readonly watchedSafetyTtlMs: number
  private readonly rebuildDebounceMs: number
  private readonly hasCoveringWatchRoot: (rootPath: string) => boolean
  private readonly now: () => number
  private mutationEpoch = 0
  private disposed = false

  constructor(options: QuickOpenFileInventoryCacheOptions = {}) {
    this.store = new QuickOpenInventoryLruStore(
      options.maxEntries ?? DEFAULT_MAX_ENTRIES,
      options.maxTotalBytes ?? DEFAULT_QUICK_OPEN_INVENTORY_MAX_TOTAL_BYTES
    )
    this.coldScanGate = new QuickOpenColdScanGate(options.maxConcurrentColdScans)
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

    let entry = this.store.getOrCreate(args.key, args.rootPath, args.scan, this.mutationEpoch)
    const requiredVersion = entry.mutationVersion

    while (true) {
      if (this.disposed) {
        throw fileListingCancellationError(args.signal)
      }
      entry = this.store.getOrCreate(args.key, args.rootPath, args.scan, this.mutationEpoch)
      entry.scanFn = args.scan
      this.store.touch(entry)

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
          entry.scanController !== null &&
          (!this.store.hasCurrent(entry) ||
            this.coldScanGate.isWaiting(entry.scanController.signal))
        ) {
          entry.scanController.abort()
        }
      }
    }
  }

  /** Runs an uncached capacity-fallback traversal through the cold-scan gate while preserving caller cancellation. */
  runFallbackScan<T>(scan: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.coldScanGate.runWithLinkedAbort(this.inFlightControllers, scan, signal)
  }

  invalidateForWatchEvents(
    watchRootPath: string,
    events: readonly QuickOpenInventoryWatchEvent[]
  ): void {
    if (this.disposed || events.length === 0 || this.store.size === 0) {
      return
    }
    for (const entry of this.store.values()) {
      if (
        watchRootOverlapsEntry(entry.rootPath, watchRootPath) &&
        watchEventsAffectEntry(entry.rootPath, events)
      ) {
        this.markDirtyAndScheduleRebuild(entry)
      }
    }
  }

  invalidateForWatchInterruption(watchRootPath: string): void {
    if (this.disposed || this.store.size === 0) {
      return
    }
    for (const entry of this.store.values()) {
      if (watchRootOverlapsEntry(entry.rootPath, watchRootPath)) {
        this.markDirtyAndScheduleRebuild(entry)
      }
    }
  }

  dispose(): void {
    this.disposed = true
    this.store.clear()
    this.coldScanGate.dispose()
    for (const controller of this.inFlightControllers) {
      controller.abort()
    }
    this.inFlightControllers.clear()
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
    if (!this.disposed && this.store.hasCurrent(entry) && entry.paths === paths) {
      if (entry.indexedFiles !== null) {
        return entry.indexedFiles
      }
      const indexed = prepareQuickOpenFiles(paths)
      const nextBytes = entry.estimatedBytes + estimateQuickOpenIndexedFilesBytes(indexed)
      if (nextBytes > this.store.maxTotalBytes) {
        return indexed
      }
      entry.indexedFiles = indexed
      this.store.setEstimatedBytes(entry, nextBytes)
      this.store.evictOverBudget(entry.key)
      return entry.indexedFiles
    }
    return prepareQuickOpenFiles(paths)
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
    clearInventoryRebuildTimer(entry)
    if (this.disposed || entry.capacityExceeded) {
      return
    }
    const timer = setTimeout(() => {
      entry.rebuildTimer = null
      if (this.disposed || !this.store.hasCurrent(entry) || !entry.dirty) {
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
    clearInventoryRebuildTimer(entry)
    const startedVersion = entry.mutationVersion
    const coveredAtStart = this.hasCoveringWatchRoot(entry.rootPath)
    const controller = new AbortController()
    this.inFlightControllers.add(controller)
    entry.scanController = controller
    entry.scanStartedVersion = startedVersion
    const isColdScan = entry.paths === null
    const runScan = isColdScan
      ? this.coldScanGate.run(controller.signal, (sig) => entry.scanFn(sig))
      : entry.scanFn(controller.signal)
    const scanPromise = runScan
      .then((paths) => {
        this.inFlightControllers.delete(controller)
        if (entry.scan === scanPromise) {
          entry.scan = null
          entry.scanController = null
        }
        if (!this.disposed && this.store.hasCurrent(entry)) {
          const pathsBytes = estimateFileInventoryPathsBytes(paths)
          if (pathsBytes > this.store.maxTotalBytes) {
            this.store.evict(entry)
            return paths
          }
          entry.paths = paths
          entry.indexedFiles = null
          entry.capacityExceeded = false
          entry.completedAt = this.now()
          entry.coveredByWatchAtScan = coveredAtStart && this.hasCoveringWatchRoot(entry.rootPath)
          this.store.setEstimatedBytes(entry, pathsBytes)
          this.store.evictOverBudget(entry.key)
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
        if (!this.disposed && this.store.hasCurrent(entry)) {
          if (error instanceof FileInventoryCapacityError) {
            entry.paths = null
            entry.indexedFiles = null
            this.store.setEstimatedBytes(entry, 0)
            entry.capacityExceeded = true
            entry.completedAt = this.now()
            entry.coveredByWatchAtScan = coveredAtStart && this.hasCoveringWatchRoot(entry.rootPath)
            if (entry.mutationVersion === startedVersion) {
              entry.dirty = false
            }
          } else if (entry.paths === null) {
            this.store.evict(entry)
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
