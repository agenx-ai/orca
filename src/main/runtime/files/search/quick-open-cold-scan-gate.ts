import {
  quickOpenIdentifierBoundaryCount,
  type QuickOpenIndexedFile
} from '../../../../shared/quick-open/quick-open-path-search'
import { fileListingCancellationError } from '../../../../shared/file-listing/file-listing-cancellation'

/**
 * Shared LRU byte ceiling across all cached Quick Open inventories in orcad.
 * One max-budget listing (64 MiB paths) plus its search index uses ~150 MiB, and a 100k-path
 * repo uses ~90 MiB indexed; 256 MiB fits a max-budget monorepo or 2–3 large repos (or all 8
 * typical workspaces) while avoiding the old 8 × ~90 MiB (~720 MiB) unbounded peak.
 */
export const DEFAULT_QUICK_OPEN_INVENTORY_MAX_TOTAL_BYTES = 256 * 1024 * 1024

/** Caps simultaneous cold scans for distinct keys (at most 2 × 64 MiB uncached listings in flight). */
export const DEFAULT_QUICK_OPEN_MAX_CONCURRENT_COLD_SCANS = 2

// Calibrated with V8 `--expose-gc` on 100k paths (lowercase, CamelCase, 13-boundary CamelCase, UTF-16):
// WeakMap entry + Set + OrderedHashSet backing table averages ~128 B base + ~24 B per boundary index.
const IDENTIFIER_BOUNDARY_SET_BASE_BYTES = 128
const IDENTIFIER_BOUNDARY_ENTRY_BYTES = 24
// Object header/fields + array slot (64 B) + lastMatches WeakMap pointer slot (8 B).
const INDEXED_FILE_BASE_BYTES = 72

/** Estimates retained heap bytes of `QuickOpenIndexedFile[]`, including `identifierBoundaries` and `lastMatches`. */
export function estimateQuickOpenIndexedFilesBytes(
  indexedFiles: readonly QuickOpenIndexedFile[]
): number {
  let bytes = 0
  for (const item of indexedFiles) {
    bytes +=
      item.lowerPath.length * 2 + 64 + item.lowerFilename.length * 2 + 64 + INDEXED_FILE_BASE_BYTES
    const boundaryCount = quickOpenIdentifierBoundaryCount(item)
    if (boundaryCount > 0) {
      bytes += IDENTIFIER_BOUNDARY_SET_BASE_BYTES + boundaryCount * IDENTIFIER_BOUNDARY_ENTRY_BYTES
    }
  }
  return bytes
}

type ColdScanWaiter = {
  signal: AbortSignal
  onAbort: () => void
  grant: () => void
  reject: (error: unknown) => void
}

function invokeScanSafely<T>(
  signal: AbortSignal,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  try {
    return Promise.resolve(fn(signal))
  } catch (error) {
    return Promise.reject(error)
  }
}

/** Bounds concurrent cold inventory scans across distinct keys while preserving sync start when a slot is free. */
export class QuickOpenColdScanGate {
  private readonly maxConcurrent: number
  private readonly waiters: ColdScanWaiter[] = []
  private readonly waitingSignals = new Set<AbortSignal>()
  private active = 0
  private disposed = false

  constructor(maxConcurrent = DEFAULT_QUICK_OPEN_MAX_CONCURRENT_COLD_SCANS) {
    this.maxConcurrent = Math.max(1, Math.floor(maxConcurrent))
  }

  run<T>(signal: AbortSignal, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.disposed || signal.aborted) {
      return Promise.reject(fileListingCancellationError(signal))
    }
    if (this.active < this.maxConcurrent) {
      this.active += 1
      return this.runWithGrantedSlot(signal, fn)
    }
    return this.waitForSlot(signal).then(() => this.runWithGrantedSlot(signal, fn))
  }

  /** Links a caller signal into `inFlightControllers` so either caller abort or cache dispose cancels the gated scan. */
  runWithLinkedAbort<T>(
    inFlightControllers: Set<AbortController>,
    fn: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    if (this.disposed || signal?.aborted) {
      return Promise.reject(fileListingCancellationError(signal))
    }
    const controller = new AbortController()
    const onAbort = (): void => controller.abort(signal?.reason)
    signal?.addEventListener('abort', onAbort, { once: true })
    inFlightControllers.add(controller)
    return this.run(controller.signal, fn).finally(() => {
      signal?.removeEventListener('abort', onAbort)
      inFlightControllers.delete(controller)
    })
  }

  isWaiting(signal: AbortSignal): boolean {
    return this.waitingSignals.has(signal)
  }

  dispose(): void {
    this.disposed = true
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()
      if (!waiter) {
        continue
      }
      waiter.signal.removeEventListener('abort', waiter.onAbort)
      this.waitingSignals.delete(waiter.signal)
      waiter.reject(fileListingCancellationError(waiter.signal))
    }
  }

  private runWithGrantedSlot<T>(
    signal: AbortSignal,
    fn: (signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    let released = false
    const release = (): void => {
      if (released) {
        return
      }
      released = true
      this.releaseSlot()
    }
    if (this.disposed || signal.aborted) {
      release()
      return Promise.reject(fileListingCancellationError(signal))
    }
    return invokeScanSafely(signal, fn).finally(release)
  }

  private waitForSlot(signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const waiter: ColdScanWaiter = {
        signal,
        onAbort: () => {
          const index = this.waiters.indexOf(waiter)
          if (index !== -1) {
            this.waiters.splice(index, 1)
          }
          this.waitingSignals.delete(signal)
          reject(fileListingCancellationError(signal))
        },
        grant: () => {
          signal.removeEventListener('abort', waiter.onAbort)
          this.waitingSignals.delete(signal)
          resolve()
        },
        reject
      }
      this.waiters.push(waiter)
      this.waitingSignals.add(signal)
      signal.addEventListener('abort', waiter.onAbort, { once: true })
    })
  }

  private releaseSlot(): void {
    if (!this.disposed) {
      while (this.waiters.length > 0) {
        const next = this.waiters.shift()
        if (!next) {
          break
        }
        if (next.signal.aborted) {
          next.signal.removeEventListener('abort', next.onAbort)
          this.waitingSignals.delete(next.signal)
          continue
        }
        next.grant()
        return
      }
    }
    this.active = Math.max(0, this.active - 1)
  }
}
