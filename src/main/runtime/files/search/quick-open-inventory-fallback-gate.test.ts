import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FileInventoryCapacityError } from '../../../../shared/file-listing/file-inventory-budget'
import { Store } from '../../../persistence/loading-store/store'

const listQuickOpenFilesMock = vi.hoisted(() => vi.fn())
const searchHostQuickOpenFilePathsMock = vi.hoisted(() => vi.fn())

vi.mock('../../../ipc/filesystem/search/filesystem-list-files', () => ({
  listQuickOpenFiles: listQuickOpenFilesMock
}))

vi.mock('../../../ipc/filesystem/search/filesystem-search-file-paths', () => ({
  searchQuickOpenFilePaths: searchHostQuickOpenFilePathsMock
}))

import { QuickOpenFileInventoryCache } from './quick-open-file-inventory-cache'
import { searchCachedQuickOpenPaths } from './quick-open-file-inventory-helpers'

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve()
  }
}

describe('searchCachedQuickOpenPaths capacity fallback concurrency gate', () => {
  beforeEach(() => {
    listQuickOpenFilesMock.mockReset()
    searchHostQuickOpenFilePathsMock.mockReset()
  })

  it('gates concurrent capacity-overflow fallback scans, preserves per-request abort, and does not cache fallback results', async () => {
    const store = new Store({ serializedState: JSON.stringify({ settings: {} }) })
    const cache = new QuickOpenFileInventoryCache({
      maxConcurrentColdScans: 1,
      hasCoveringWatchRoot: () => true,
      now: () => 1_000
    })

    // Cold inventory scan fails with capacity error; concurrent requests share this cold scan.
    const coldDeferred: { reject: ((err: unknown) => void) | null } = { reject: null }
    listQuickOpenFilesMock.mockImplementation(
      (_root: string, _store: unknown, _ex: unknown, _sig: unknown, maxResults?: number) => {
        if (maxResults === undefined) {
          return new Promise<string[]>((_resolve, reject) => {
            coldDeferred.reject = reject
          })
        }
        return Promise.resolve(['fallback-empty.ts'])
      }
    )

    const fallbackResolvers: ((result: {
      paths: string[]
      totalCount: number
      truncated: boolean
    }) => void)[] = []
    let activeFallbacks = 0
    let peakFallbacks = 0
    searchHostQuickOpenFilePathsMock.mockImplementation(
      (_root: string, _store: unknown, opts: { query: string; signal?: AbortSignal }) => {
        activeFallbacks += 1
        peakFallbacks = Math.max(peakFallbacks, activeFallbacks)
        return new Promise((resolve, reject) => {
          const onAbort = (): void => {
            activeFallbacks -= 1
            reject(new Error('aborted'))
          }
          opts.signal?.addEventListener('abort', onAbort, { once: true })
          fallbackResolvers.push((res) => {
            opts.signal?.removeEventListener('abort', onAbort)
            activeFallbacks -= 1
            resolve(res)
          })
        })
      }
    )

    const baseArgs = {
      cache,
      executionHostId: 'local',
      worktreeId: 'wt-big',
      rootPath: '/big-repo',
      store,
      limit: 20,
      includeIgnored: false,
      followSymlinks: false
    }

    const req1 = searchCachedQuickOpenPaths({ ...baseArgs, query: 'alpha', trimmedQuery: 'alpha' })
    const abort2 = new AbortController()
    const req2 = searchCachedQuickOpenPaths({
      ...baseArgs,
      query: 'beta',
      trimmedQuery: 'beta',
      signal: abort2.signal
    })
    const req3 = searchCachedQuickOpenPaths({ ...baseArgs, query: 'gamma', trimmedQuery: 'gamma' })

    // Only one cold scan started for all three concurrent callers.
    expect(listQuickOpenFilesMock).toHaveBeenCalledTimes(1)

    // Cold scan hits capacity overflow -> all three fall back, gated to maxConcurrentColdScans = 1.
    coldDeferred.reject?.(new FileInventoryCapacityError())
    await flushMicrotasks()

    expect(searchHostQuickOpenFilePathsMock).toHaveBeenCalledTimes(1)
    expect(peakFallbacks).toBe(1)

    // Cancel req2 while it is queued in the gate: it rejects and never starts its host traversal.
    abort2.abort()
    await expect(req2).rejects.toThrow()

    // Finish req1 -> req3 immediately runs in the freed slot.
    fallbackResolvers[0]?.({ paths: ['alpha.ts'], totalCount: 1, truncated: false })
    expect(await req1).toEqual({ paths: ['alpha.ts'], totalCount: 1, truncated: false })

    await flushMicrotasks()
    expect(searchHostQuickOpenFilePathsMock).toHaveBeenCalledTimes(2)
    expect(peakFallbacks).toBe(1)

    fallbackResolvers[1]?.({ paths: ['gamma.ts'], totalCount: 1, truncated: false })
    expect(await req3).toEqual({ paths: ['gamma.ts'], totalCount: 1, truncated: false })

    // Subsequent call hitting the cached capacityExceeded entry also goes through the gate and does NOT cache fallback.
    const req4 = searchCachedQuickOpenPaths({ ...baseArgs, query: 'alpha', trimmedQuery: 'alpha' })
    const req5 = searchCachedQuickOpenPaths({ ...baseArgs, query: 'delta', trimmedQuery: 'delta' })
    await flushMicrotasks()
    expect(listQuickOpenFilesMock).toHaveBeenCalledTimes(1)
    expect(searchHostQuickOpenFilePathsMock).toHaveBeenCalledTimes(3)
    expect(peakFallbacks).toBe(1)

    fallbackResolvers[2]?.({ paths: ['alpha-fresh.ts'], totalCount: 1, truncated: false })
    expect(await req4).toEqual({ paths: ['alpha-fresh.ts'], totalCount: 1, truncated: false })
    await flushMicrotasks()
    expect(searchHostQuickOpenFilePathsMock).toHaveBeenCalledTimes(4)
    fallbackResolvers[3]?.({ paths: ['delta.ts'], totalCount: 1, truncated: false })
    expect(await req5).toEqual({ paths: ['delta.ts'], totalCount: 1, truncated: false })
    expect(peakFallbacks).toBe(1)

    // Empty-query fallback (`listQuickOpenFiles` with maxResults) also passes through the same gate.
    const emptyFallbackResolvers: ((paths: string[]) => void)[] = []
    let activeEmptyFallbacks = 0
    let peakEmptyFallbacks = 0
    listQuickOpenFilesMock.mockImplementation(
      (_root: string, _store: unknown, _ex: unknown, _sig: unknown, maxResults?: number) => {
        if (maxResults !== undefined) {
          activeEmptyFallbacks += 1
          peakEmptyFallbacks = Math.max(peakEmptyFallbacks, activeEmptyFallbacks)
          return new Promise<string[]>((resolve) => {
            emptyFallbackResolvers.push((paths) => {
              activeEmptyFallbacks -= 1
              resolve(paths)
            })
          })
        }
        return Promise.reject(new FileInventoryCapacityError())
      }
    )
    const empty1 = searchCachedQuickOpenPaths({ ...baseArgs, query: '', trimmedQuery: '' })
    const empty2 = searchCachedQuickOpenPaths({ ...baseArgs, query: '', trimmedQuery: '' })
    await flushMicrotasks()
    expect(emptyFallbackResolvers).toHaveLength(1)
    expect(peakEmptyFallbacks).toBe(1)
    emptyFallbackResolvers[0]?.(['a.ts'])
    expect(await empty1).toEqual({ paths: ['a.ts'], totalCount: 1, truncated: false })
    await flushMicrotasks()
    expect(emptyFallbackResolvers).toHaveLength(2)
    emptyFallbackResolvers[1]?.(['b.ts'])
    expect(await empty2).toEqual({ paths: ['b.ts'], totalCount: 1, truncated: false })
    expect(peakEmptyFallbacks).toBe(1)
  })
})
