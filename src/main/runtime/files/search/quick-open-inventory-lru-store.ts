import {
  createQuickOpenInventoryCacheEntry,
  type QuickOpenInventoryCacheEntry
} from './quick-open-file-inventory-helpers'

/** Memory- and count-bounded LRU store for Quick Open inventory cache entries. */
export class QuickOpenInventoryLruStore {
  private readonly entries = new Map<string, QuickOpenInventoryCacheEntry>()
  private totalEstimatedBytes = 0

  constructor(
    private readonly maxEntries: number,
    readonly maxTotalBytes: number
  ) {}

  get size(): number {
    return this.entries.size
  }

  values(): IterableIterator<QuickOpenInventoryCacheEntry> {
    return this.entries.values()
  }

  hasCurrent(entry: QuickOpenInventoryCacheEntry): boolean {
    return this.entries.get(entry.key) === entry
  }

  getOrCreate(
    key: string,
    rootPath: string,
    scanFn: (signal: AbortSignal) => Promise<string[]>,
    mutationEpoch: number
  ): QuickOpenInventoryCacheEntry {
    const existing = this.entries.get(key)
    if (existing) {
      return existing
    }
    const created = createQuickOpenInventoryCacheEntry(key, rootPath, scanFn, mutationEpoch)
    this.entries.set(key, created)
    this.evictOverBudget(created.key)
    return created
  }

  touch(entry: QuickOpenInventoryCacheEntry): void {
    this.entries.delete(entry.key)
    this.entries.set(entry.key, entry)
  }

  setEstimatedBytes(entry: QuickOpenInventoryCacheEntry, nextBytes: number): void {
    if (this.entries.get(entry.key) !== entry) {
      return
    }
    this.totalEstimatedBytes += nextBytes - entry.estimatedBytes
    entry.estimatedBytes = nextBytes
  }

  evict(entry: QuickOpenInventoryCacheEntry): void {
    if (this.entries.get(entry.key) === entry) {
      this.entries.delete(entry.key)
    }
    this.totalEstimatedBytes = Math.max(0, this.totalEstimatedBytes - entry.estimatedBytes)
    entry.estimatedBytes = 0
    clearInventoryRebuildTimer(entry)
    if (entry.scanController && entry.activeWaiters === 0) {
      entry.scanController.abort()
    }
  }

  evictOverBudget(protectedKey?: string): void {
    for (const [key, entry] of this.entries) {
      if (this.entries.size <= this.maxEntries && this.totalEstimatedBytes <= this.maxTotalBytes) {
        break
      }
      if (key === protectedKey) {
        continue
      }
      this.evict(entry)
    }
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      clearInventoryRebuildTimer(entry)
      entry.estimatedBytes = 0
    }
    this.entries.clear()
    this.totalEstimatedBytes = 0
  }
}

export function clearInventoryRebuildTimer(entry: QuickOpenInventoryCacheEntry): void {
  if (entry.rebuildTimer !== null) {
    clearTimeout(entry.rebuildTimer)
    entry.rebuildTimer = null
  }
}
