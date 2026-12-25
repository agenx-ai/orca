import { describe, expect, it, vi } from 'vitest'
import { estimateFileInventoryPathsBytes } from '../../../../shared/file-listing/file-inventory-budget'
import { prepareQuickOpenFiles } from '../../../../shared/quick-open/quick-open-path-search'
import { estimateQuickOpenIndexedFilesBytes } from './quick-open-cold-scan-gate'
import { QuickOpenFileInventoryCache } from './quick-open-file-inventory-cache'

function makePaths(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}/dir/file-${index}.ts`)
}

describe('QuickOpenFileInventoryCache memory budget and cold-scan concurrency', () => {
  it('accounts for search index bytes and evicts LRU entries when total exceeds maxTotalBytes', async () => {
    const k1Paths = makePaths('repo-one', 4)
    const k2Paths = makePaths('repo-two', 4)
    const k1PathsBytes = estimateFileInventoryPathsBytes(k1Paths)
    const k2PathsBytes = estimateFileInventoryPathsBytes(k2Paths)
    const k2IndexedBytes = estimateQuickOpenIndexedFilesBytes(prepareQuickOpenFiles(k2Paths))

    // Budget fits both unindexed path lists together, or one indexed entry, but not both once k2 builds its index.
    const maxTotalBytes = Math.max(k1PathsBytes + k2PathsBytes, k2PathsBytes + k2IndexedBytes) + 1
    expect(k1PathsBytes + k2PathsBytes + k2IndexedBytes).toBeGreaterThan(maxTotalBytes)

    const cache = new QuickOpenFileInventoryCache({
      maxEntries: 8,
      maxTotalBytes,
      hasCoveringWatchRoot: () => true,
      now: () => 1_000
    })
    const scan1 = vi.fn(async () => k1Paths)
    const scan2 = vi.fn(async () => k2Paths)

    // Both unindexed entries fit simultaneously.
    await cache.getSnapshot({ key: 'k1', rootPath: '/r1', requireIndexed: false, scan: scan1 })
    await cache.getSnapshot({ key: 'k2', rootPath: '/r2', requireIndexed: false, scan: scan2 })
    await cache.getSnapshot({ key: 'k1', rootPath: '/r1', requireIndexed: false, scan: scan1 })
    expect(scan1).toHaveBeenCalledTimes(1)
    expect(scan2).toHaveBeenCalledTimes(1)

    // Touch k1 so k2 is oldest, then request k2 indexed: building k2's index exceeds maxTotalBytes and evicts k1.
    const k2Indexed = await cache.getSnapshot({
      key: 'k2',
      rootPath: '/r2',
      requireIndexed: true,
      scan: scan2
    })
    expect(k2Indexed.indexedFiles).toHaveLength(k2Paths.length)
    expect(scan2).toHaveBeenCalledTimes(1)

    // k2 stays hot (no rescan), while k1 was evicted by total-byte LRU and must rescan.
    await cache.getSnapshot({ key: 'k2', rootPath: '/r2', requireIndexed: true, scan: scan2 })
    expect(scan2).toHaveBeenCalledTimes(1)

    await cache.getSnapshot({ key: 'k1', rootPath: '/r1', requireIndexed: false, scan: scan1 })
    expect(scan1).toHaveBeenCalledTimes(2)
  })

  it('evicts the truly least-recently-used entry under memory pressure', async () => {
    const paths = makePaths('pkg', 4)
    const indexedEntryBytes =
      estimateFileInventoryPathsBytes(paths) +
      estimateQuickOpenIndexedFilesBytes(prepareQuickOpenFiles(paths))

    const cache = new QuickOpenFileInventoryCache({
      maxEntries: 8,
      // Fits exactly 2 indexed entries.
      maxTotalBytes: indexedEntryBytes * 2,
      hasCoveringWatchRoot: () => true,
      now: () => 1_000
    })
    const scan1 = vi.fn(async () => paths)
    const scan2 = vi.fn(async () => paths)
    const scan3 = vi.fn(async () => paths)

    await cache.getSnapshot({ key: 'k1', rootPath: '/r1', requireIndexed: true, scan: scan1 })
    await cache.getSnapshot({ key: 'k2', rootPath: '/r2', requireIndexed: true, scan: scan2 })
    // Refresh k1 so k2 becomes the oldest entry.
    await cache.getSnapshot({ key: 'k1', rootPath: '/r1', requireIndexed: true, scan: scan1 })
    // Adding k3 must evict k2, keeping k1 and k3.
    await cache.getSnapshot({ key: 'k3', rootPath: '/r3', requireIndexed: true, scan: scan3 })

    await cache.getSnapshot({ key: 'k1', rootPath: '/r1', requireIndexed: true, scan: scan1 })
    await cache.getSnapshot({ key: 'k3', rootPath: '/r3', requireIndexed: true, scan: scan3 })
    expect(scan1).toHaveBeenCalledTimes(1)
    expect(scan3).toHaveBeenCalledTimes(1)

    await cache.getSnapshot({ key: 'k2', rootPath: '/r2', requireIndexed: true, scan: scan2 })
    expect(scan2).toHaveBeenCalledTimes(2)
  })

  it('does not retain an entry or index that exceeds maxTotalBytes on its own', async () => {
    const paths = makePaths('big', 4)
    const pathsBytes = estimateFileInventoryPathsBytes(paths)
    const indexedBytes = estimateQuickOpenIndexedFilesBytes(prepareQuickOpenFiles(paths))

    // Budget fits paths alone, but not paths + index.
    const cache = new QuickOpenFileInventoryCache({
      maxTotalBytes: pathsBytes + Math.floor(indexedBytes / 2),
      hasCoveringWatchRoot: () => true,
      now: () => 1_000
    })
    const scan = vi.fn(async () => paths)

    const snap1 = await cache.getSnapshot({
      key: 'k1',
      rootPath: '/big',
      requireIndexed: true,
      scan
    })
    const snap2 = await cache.getSnapshot({
      key: 'k1',
      rootPath: '/big',
      requireIndexed: true,
      scan
    })
    // Paths stayed cached (no rescan), while the oversized index was not retained (computed fresh).
    expect(scan).toHaveBeenCalledTimes(1)
    expect(snap1.indexedFiles).not.toBe(snap2.indexedFiles)

    // Budget smaller than paths alone: caller still gets snapshot, but entry is not retained in cache.
    const tinyCache = new QuickOpenFileInventoryCache({
      maxTotalBytes: Math.floor(pathsBytes / 2),
      hasCoveringWatchRoot: () => true,
      now: () => 1_000
    })
    const tinyScan = vi.fn(async () => paths)
    const first = await tinyCache.getSnapshot({
      key: 'k-tiny',
      rootPath: '/tiny',
      requireIndexed: false,
      scan: tinyScan
    })
    expect(first.paths).toEqual(paths)
    await tinyCache.getSnapshot({
      key: 'k-tiny',
      rootPath: '/tiny',
      requireIndexed: false,
      scan: tinyScan
    })
    expect(tinyScan).toHaveBeenCalledTimes(2)
  })

  it('limits concurrent cold scans for different keys while coalescing same-key callers', async () => {
    const cache = new QuickOpenFileInventoryCache({
      maxConcurrentColdScans: 2,
      hasCoveringWatchRoot: () => true,
      now: () => 1_000
    })
    const started: string[] = []
    const resolvers = new Map<string, (paths: string[]) => void>()

    const makeScan = (key: string) =>
      vi.fn(
        () =>
          new Promise<string[]>((resolve) => {
            started.push(key)
            resolvers.set(key, resolve)
          })
      )

    const scan1 = makeScan('k1')
    const scan2 = makeScan('k2')
    const scan3 = makeScan('k3')

    const p1a = cache.getSnapshot({ key: 'k1', rootPath: '/r1', scan: scan1 })
    // Second caller for same key k1 reuses k1's scan without consuming another slot.
    const p1b = cache.getSnapshot({ key: 'k1', rootPath: '/r1', scan: scan1 })
    const p2 = cache.getSnapshot({ key: 'k2', rootPath: '/r2', scan: scan2 })
    // Third distinct key k3 must wait until one of the 2 cold-scan slots is released.
    const p3a = cache.getSnapshot({ key: 'k3', rootPath: '/r3', scan: scan3 })
    // Second caller for queued key k3 also coalesces on k3's single queued scan.
    const p3b = cache.getSnapshot({ key: 'k3', rootPath: '/r3', scan: scan3 })

    expect(started).toEqual(['k1', 'k2'])
    expect(scan1).toHaveBeenCalledTimes(1)
    expect(scan2).toHaveBeenCalledTimes(1)
    expect(scan3).toHaveBeenCalledTimes(0)

    // Finish k1 -> k3 immediately acquires the freed slot.
    resolvers.get('k1')?.(['a.ts'])
    const [r1a, r1b] = await Promise.all([p1a, p1b])
    expect(r1a.paths).toEqual(['a.ts'])
    expect(r1b.paths).toEqual(['a.ts'])

    await Promise.resolve()
    expect(started).toEqual(['k1', 'k2', 'k3'])
    expect(scan3).toHaveBeenCalledTimes(1)

    resolvers.get('k2')?.(['b.ts'])
    resolvers.get('k3')?.(['c.ts'])
    const [r2, r3a, r3b] = await Promise.all([p2, p3a, p3b])
    expect(r2.paths).toEqual(['b.ts'])
    expect(r3a.paths).toEqual(['c.ts'])
    expect(r3b.paths).toEqual(['c.ts'])
  })

  it('drops a queued cold scan without running it when all its callers abort', async () => {
    const cache = new QuickOpenFileInventoryCache({
      maxConcurrentColdScans: 1,
      hasCoveringWatchRoot: () => true,
      now: () => 1_000
    })
    const deferred1: { resolve: ((paths: string[]) => void) | null } = { resolve: null }
    const scan1 = vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          deferred1.resolve = resolve
        })
    )
    const scan2 = vi.fn(async () => ['never.ts'])
    const scan3 = vi.fn(async () => ['third.ts'])

    const p1 = cache.getSnapshot({ key: 'k1', rootPath: '/r1', scan: scan1 })
    const abort2 = new AbortController()
    const p2 = cache.getSnapshot({
      key: 'k2',
      rootPath: '/r2',
      scan: scan2,
      signal: abort2.signal
    })
    const p3 = cache.getSnapshot({ key: 'k3', rootPath: '/r3', scan: scan3 })

    expect(scan1).toHaveBeenCalledTimes(1)
    expect(scan2).toHaveBeenCalledTimes(0)
    expect(scan3).toHaveBeenCalledTimes(0)

    // Abort k2 while it is still queued; k2 must reject and never run scan2.
    abort2.abort()
    await expect(p2).rejects.toThrow()

    deferred1.resolve?.(['first.ts'])
    expect((await p1).paths).toEqual(['first.ts'])
    expect((await p3).paths).toEqual(['third.ts'])
    expect(scan2).not.toHaveBeenCalled()
    expect(scan3).toHaveBeenCalledTimes(1)
  })

  it('includes identifierBoundaries Set overhead in indexed byte estimation and LRU eviction', async () => {
    const lowerPaths = ['src/alpha/beta-gamma-delta.ts', 'src/alpha/omega-sigma-theta.ts']
    const camelPaths = ['src/alpha/betaGammaDelta.ts', 'src/alpha/omegaSigmaTheta.ts']
    // Make string lengths identical so the only difference is the identifierBoundaries Sets.
    expect(camelPaths.map((p) => p.length)).toEqual([27, 28])
    const sameLenLower = ['src/alpha/betagammadelta.ts', 'src/alpha/omegasigmatheta.ts']
    expect(sameLenLower.map((p) => p.length)).toEqual(camelPaths.map((p) => p.length))

    const lowerBytes = estimateQuickOpenIndexedFilesBytes(prepareQuickOpenFiles(sameLenLower))
    const camelBytes = estimateQuickOpenIndexedFilesBytes(prepareQuickOpenFiles(camelPaths))
    // Each CamelCase path has 2 word boundaries -> 128 + 2 * 24 = 176 B each (352 B across 2 files).
    expect(camelBytes - lowerBytes).toBe(2 * (128 + 2 * 24))

    // Budget fits both entries if boundary sets were ignored, but exceeds budget once boundaries are counted.
    const baseEntryBytes = estimateFileInventoryPathsBytes(sameLenLower) + lowerBytes
    const cache = new QuickOpenFileInventoryCache({
      maxTotalBytes: baseEntryBytes * 2 + 100,
      hasCoveringWatchRoot: () => true,
      now: () => 1_000
    })
    const scanLower = vi.fn(async () => lowerPaths)
    const scanCamel = vi.fn(async () => camelPaths)

    await cache.getSnapshot({
      key: 'k-lower',
      rootPath: '/lower',
      requireIndexed: true,
      scan: scanLower
    })
    await cache.getSnapshot({
      key: 'k-camel',
      rootPath: '/camel',
      requireIndexed: true,
      scan: scanCamel
    })

    // Boundary-set memory pushed total over maxTotalBytes, evicting k-lower.
    await cache.getSnapshot({
      key: 'k-lower',
      rootPath: '/lower',
      requireIndexed: true,
      scan: scanLower
    })
    expect(scanLower).toHaveBeenCalledTimes(2)
  })
})
