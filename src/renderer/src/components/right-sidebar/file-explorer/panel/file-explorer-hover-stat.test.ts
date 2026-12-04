import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import {
  createFileExplorerHoverStatCache,
  formatFileExplorerHoverStat,
  getFileExplorerHoverDisplayPath,
  type FileExplorerHoverStat
} from './file-explorer-hover-stat'

const interpolateTranslate: Translate = (_key, fallback, options) => {
  let result = fallback
  if (options) {
    for (const [name, value] of Object.entries(options)) {
      result = result.replaceAll(`{{${name}}}`, String(value))
    }
  }
  return result
}

function createDeferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('createFileExplorerHoverStatCache', () => {
  it('caches stat results, normalizes Windows paths, and expires after ttl', async () => {
    let clock = 1_000
    let fetchCount = 0
    const cache = createFileExplorerHoverStatCache({ ttlMs: 5_000, now: () => clock })
    const stat: FileExplorerHoverStat = { size: 2048, mtime: 1_700_000_000_000, isDirectory: false }

    const first = await cache.load('C:\\Repo\\src\\App.tsx', async () => {
      fetchCount += 1
      return stat
    })
    expect(first).toEqual(stat)
    expect(fetchCount).toBe(1)

    // Matching path with different casing/separators hits the cache synchronously.
    expect(cache.get('c:/repo/src/app.tsx', clock + 4_999)).toEqual(stat)
    const cached = await cache.load('c:/repo/src/app.tsx', async () => {
      fetchCount += 1
      return { size: 999, mtime: 1_700_000_001_000, isDirectory: false }
    })
    expect(cached).toEqual(stat)
    expect(fetchCount).toBe(1)

    // Expired entry misses and reloads.
    clock += 5_001
    expect(cache.get('C:\\Repo\\src\\App.tsx')).toBeNull()
    const reloaded = await cache.load('C:\\Repo\\src\\App.tsx', async () => {
      fetchCount += 1
      return { size: 4096, mtime: 1_700_000_005_000, isDirectory: false }
    })
    expect(reloaded?.size).toBe(4096)
    expect(fetchCount).toBe(2)
  })

  it('deduplicates concurrent requests and does not cache failures', async () => {
    const cache = createFileExplorerHoverStatCache()
    let calls = 0
    const pending = createDeferred<FileExplorerHoverStat | null>()

    const firstPromise = cache.load('/repo/a.ts', () => {
      calls += 1
      return pending.promise
    })
    const secondPromise = cache.load('/repo/a.ts', async () => {
      calls += 1
      return { size: 1, mtime: 1, isDirectory: false }
    })
    expect(calls).toBe(1)

    pending.resolve({ size: 512, mtime: 1_700_000_000_000, isDirectory: false })
    expect(await Promise.all([firstPromise, secondPromise])).toEqual([
      { size: 512, mtime: 1_700_000_000_000, isDirectory: false },
      { size: 512, mtime: 1_700_000_000_000, isDirectory: false }
    ])

    let failCalls = 0
    const failed = await cache.load('/repo/missing.ts', async () => {
      failCalls += 1
      throw new Error('ENOENT')
    })
    expect(failed).toBeNull()
    expect(cache.get('/repo/missing.ts')).toBeNull()

    const retried = await cache.load('/repo/missing.ts', async () => {
      failCalls += 1
      return { size: 10, mtime: 1_700_000_000_000, isDirectory: false }
    })
    expect(retried?.size).toBe(10)
    expect(failCalls).toBe(2)
  })

  it('drops stale in-flight results after invalidate or clear, notifies subscribers, and evicts oldest entries past capacity', async () => {
    const cache = createFileExplorerHoverStatCache({ maxEntries: 2 })
    const notifications: (string | null)[] = []
    const unsubscribe = cache.subscribeInvalidation((path) => {
      notifications.push(path)
    })

    const stale = createDeferred<FileExplorerHoverStat>()
    const stalePromise = cache.load('/repo/a.ts', () => stale.promise)
    cache.invalidate('/repo/a.ts')
    stale.resolve({ size: 100, mtime: 1_700_000_000_000, isDirectory: false })
    expect(await stalePromise).toBeNull()
    expect(cache.get('/repo/a.ts')).toBeNull()

    const cleared = createDeferred<FileExplorerHoverStat>()
    const clearedPromise = cache.load('/repo/b.ts', () => cleared.promise)
    cache.clear()
    cleared.resolve({ size: 200, mtime: 1_700_000_000_000, isDirectory: false })
    expect(await clearedPromise).toBeNull()
    expect(cache.get('/repo/b.ts')).toBeNull()

    expect(notifications).toEqual(['/repo/a.ts', null])
    unsubscribe()
    cache.invalidate('/repo/c.ts')
    expect(notifications).toEqual(['/repo/a.ts', null])

    await cache.load('/repo/1.ts', async () => ({ size: 1, mtime: 10, isDirectory: false }))
    await cache.load('/repo/2.ts', async () => ({ size: 2, mtime: 20, isDirectory: false }))
    await cache.load('/repo/3.ts', async () => ({ size: 3, mtime: 30, isDirectory: false }))
    expect(cache.get('/repo/1.ts')).toBeNull()
    expect(cache.get('/repo/2.ts')?.size).toBe(2)
    expect(cache.get('/repo/3.ts')?.size).toBe(3)
  })
})

describe('getFileExplorerHoverDisplayPath', () => {
  it('uses absolute path for outside-project nodes and relative path otherwise', () => {
    expect(
      getFileExplorerHoverDisplayPath({
        name: 'shared.ts',
        path: '/opt/shared/shared.ts',
        relativePath: 'shared.ts',
        outsideProject: true
      })
    ).toBe('/opt/shared/shared.ts')

    expect(
      getFileExplorerHoverDisplayPath({
        name: 'App.tsx',
        path: '/repo/src/App.tsx',
        relativePath: 'src/App.tsx'
      })
    ).toBe('src/App.tsx')

    expect(
      getFileExplorerHoverDisplayPath({
        name: 'README.md',
        path: '/repo/README.md',
        relativePath: ''
      })
    ).toBe('README.md')
  })
})

describe('formatFileExplorerHoverStat', () => {
  it('returns null for directories and formats size with relative and local mtime for files', () => {
    expect(
      formatFileExplorerHoverStat(
        { size: 4096, mtime: 1_700_000_000_000, isDirectory: true },
        { now: 1_700_000_300_000, intlLocale: 'en-US', t: interpolateTranslate }
      )
    ).toBeNull()

    const mtime = Date.UTC(2026, 11, 3, 6, 30, 0)
    const now = mtime + 5 * 60_000
    const formatted = formatFileExplorerHoverStat(
      { size: 4301, mtime, isDirectory: false },
      { now, intlLocale: 'en-US', t: interpolateTranslate }
    )
    expect(formatted).not.toBeNull()
    expect(formatted?.sizeLabel).toBe('Size: 4.20 KB')
    expect(formatted?.modifiedLabel).toMatch(/^Modified: 5 minutes ago \(.+\)$/)

    const zeroMtime = formatFileExplorerHoverStat(
      { size: 0, mtime: 0, isDirectory: false },
      { now, intlLocale: 'en-US', t: interpolateTranslate }
    )
    expect(zeroMtime).toEqual({ sizeLabel: 'Size: 0 B', modifiedLabel: null })
  })
})
