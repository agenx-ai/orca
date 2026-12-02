import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FilePathSearch } from '../../../../shared/rpc-contract/filesystem/files-params'
import { FileInventoryCapacityError } from '../../../../shared/file-listing/file-inventory-budget'
import {
  QuickOpenFileInventoryCache,
  rankQuickOpenInventorySnapshot
} from './quick-open-file-inventory-cache'
import { RuntimeFileSearch, type RuntimeFileSearchHost } from './file-search'
import { LazyRuntimeFileSearch } from '../lazy-runtime-file-commands'
import {
  hasCoveringRuntimeWatchRoot,
  registerRuntimeWatchedRoot,
  unregisterRuntimeWatchedRoot
} from '../watch/runtime-watcher-event-observers'
import { listQuickOpenFiles } from '../../../ipc/filesystem/search/filesystem-list-files'
import { Store } from '../../../persistence/loading-store/store'

describe('QuickOpenFileInventoryCache review regressions (#2, #3, #8, #9, #10)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('waits on in-flight background rescan instead of serving stale cached paths (#2)', async () => {
    const cache = new QuickOpenFileInventoryCache({
      hasCoveringWatchRoot: () => true,
      now: () => Date.now()
    })
    const deferred: { resolve: ((paths: string[]) => void) | null } = { resolve: null }
    let calls = 0
    const scan = vi.fn(() => {
      calls += 1
      if (calls === 1) {
        return Promise.resolve(['src/old.ts'])
      }
      return new Promise<string[]>((resolve) => {
        deferred.resolve = resolve
      })
    })

    const initial = await cache.getSnapshot({
      key: 'k1',
      rootPath: '/repo',
      requireIndexed: true,
      scan
    })
    expect(initial.paths).toEqual(['src/old.ts'])

    // Trigger debounced watcher rescan and let it start in flight.
    cache.invalidateForWatchEvents('/repo', [{ kind: 'create', absolutePath: '/repo/src/new.ts' }])
    await vi.advanceTimersByTimeAsync(350)
    expect(scan).toHaveBeenCalledTimes(2)

    // Query arriving mid-rescan must wait on the in-flight scan, not return stale ['src/old.ts'].
    let settled = false
    const pendingQuery = cache
      .getSnapshot({
        key: 'k1',
        rootPath: '/repo',
        requireIndexed: true,
        scan
      })
      .then((snapshot) => {
        settled = true
        return snapshot
      })
    await Promise.resolve()
    await Promise.resolve()
    expect(settled).toBe(false)

    deferred.resolve?.(['src/old.ts', 'src/new.ts'])
    const refreshed = await pendingQuery
    expect(refreshed.paths).toEqual(['src/old.ts', 'src/new.ts'])
    expect(scan).toHaveBeenCalledTimes(2)
  })

  it('propagates FileInventoryCapacityError on refresh while keeping stale fallback for transient errors (#3)', async () => {
    let now = 1_000
    const cache = new QuickOpenFileInventoryCache({
      hasCoveringWatchRoot: () => false,
      unwatchedTtlMs: 500,
      now: () => now
    })
    let attempt = 0
    const scan = vi.fn(async () => {
      attempt += 1
      if (attempt === 1) {
        return ['src/v1.ts']
      }
      if (attempt === 2) {
        throw new Error('rg list timed out')
      }
      throw new FileInventoryCapacityError()
    })

    const first = await cache.getSnapshot({
      key: 'k1',
      rootPath: '/repo',
      requireIndexed: true,
      scan
    })
    expect(first.paths).toEqual(['src/v1.ts'])

    // Transient failure preserves old snapshot and stays dirty for retry.
    now += 1_000
    const afterTransientFailure = await cache.getSnapshot({
      key: 'k1',
      rootPath: '/repo',
      requireIndexed: true,
      scan
    })
    expect(afterTransientFailure.paths).toEqual(['src/v1.ts'])

    // Capacity overflow must propagate so caller falls back to streaming rg search.
    await expect(
      cache.getSnapshot({
        key: 'k1',
        rootPath: '/repo',
        requireIndexed: true,
        scan
      })
    ).rejects.toBeInstanceOf(FileInventoryCapacityError)
  })

  it('invalidates cache for POSIX root `/` and Windows drive root `C:\\` events (#9)', async () => {
    const cache = new QuickOpenFileInventoryCache({
      hasCoveringWatchRoot: () => true,
      now: () => Date.now()
    })
    const posixScan = vi.fn(async () => ['etc/hosts'])
    const winScan = vi.fn(async () => ['Windows/win.ini'])

    await cache.getSnapshot({ key: 'posix-root', rootPath: '/', scan: posixScan })
    await cache.getSnapshot({ key: 'win-root', rootPath: 'C:\\', scan: winScan })

    cache.invalidateForWatchEvents('/', [{ kind: 'create', absolutePath: '/foo.ts' }])
    await vi.advanceTimersByTimeAsync(350)
    expect(posixScan).toHaveBeenCalledTimes(2)

    cache.invalidateForWatchEvents('/', [{ kind: 'update', absolutePath: '/.gitignore' }])
    await vi.advanceTimersByTimeAsync(350)
    expect(posixScan).toHaveBeenCalledTimes(3)

    cache.invalidateForWatchEvents('C:\\', [{ kind: 'create', absolutePath: 'C:\\foo.ts' }])
    await vi.advanceTimersByTimeAsync(350)
    expect(winScan).toHaveBeenCalledTimes(2)

    cache.invalidateForWatchEvents('c:/', [{ kind: 'update', absolutePath: 'c:\\sub\\.ignore' }])
    await vi.advanceTimersByTimeAsync(350)
    expect(winScan).toHaveBeenCalledTimes(3)
  })

  it('aborts in-flight scans on dispose (terminal) and on waiterless LRU eviction (#8)', async () => {
    const cache = new QuickOpenFileInventoryCache({
      maxEntries: 1,
      hasCoveringWatchRoot: () => true,
      now: () => Date.now()
    })
    const observedSignals: AbortSignal[] = []
    let calls = 0
    const scan1 = vi.fn((signal: AbortSignal) => {
      observedSignals.push(signal)
      calls += 1
      if (calls === 1) {
        return Promise.resolve(['src/a.ts'])
      }
      return new Promise<string[]>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    })

    await cache.getSnapshot({ key: 'k1', rootPath: '/repo-1', scan: scan1 })
    // Start a waiterless background rescan for k1, then evict k1 via LRU.
    cache.invalidateForWatchEvents('/repo-1', [{ kind: 'create', absolutePath: '/repo-1/b.ts' }])
    await vi.advanceTimersByTimeAsync(350)
    expect(observedSignals[1]?.aborted).toBe(false)

    await cache.getSnapshot({
      key: 'k2',
      rootPath: '/repo-2',
      scan: async () => ['other.ts']
    })
    expect(observedSignals[1]?.aborted).toBe(true)

    // In-flight scan on k3 must be aborted when dispose() is called, and subsequent calls fail.
    let k3Signal: AbortSignal | undefined
    const pendingK3 = cache.getSnapshot({
      key: 'k3',
      rootPath: '/repo-3',
      scan: (signal) => {
        k3Signal = signal
        return new Promise<string[]>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        })
      }
    })
    cache.dispose()
    expect(k3Signal?.aborted).toBe(true)
    await expect(pendingK3).rejects.toThrow()
    await expect(
      cache.getSnapshot({
        key: 'k4',
        rootPath: '/repo-4',
        scan: async () => ['never.ts']
      })
    ).rejects.toThrow()
  })

  it('computes exact totalCount while capping returned paths to limit in one pass (#10)', () => {
    const paths = Array.from({ length: 50 }, (_, index) => `src/item-${index}.ts`)
    const ranked = rankQuickOpenInventorySnapshot({
      query: 'item',
      trimmedQuery: 'item',
      limit: 10,
      snapshot: { paths, indexedFiles: null }
    })
    expect(ranked.paths.length).toBe(10)
    expect(ranked.totalCount).toBe(50)
    expect(ranked.truncated).toBe(true)
  })

  it('waits for the next scan when joining an in-flight scan older than the latest mutation (#1)', async () => {
    const cache = new QuickOpenFileInventoryCache({
      hasCoveringWatchRoot: () => true,
      now: () => Date.now()
    })
    const resolvers: ((paths: string[]) => void)[] = []
    const scan = vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          resolvers.push(resolve)
        })
    )

    // Cold scan S1 starts before the new file is created.
    const firstQuery = cache.getSnapshot({ key: 'k1', rootPath: '/repo', scan })
    expect(scan).toHaveBeenCalledTimes(1)

    // A file is created while S1 is in flight, advancing mutationVersion.
    cache.invalidateForWatchEvents('/repo', [
      { kind: 'create', absolutePath: '/repo/src/added-mid-scan.ts' }
    ])

    // Query Q arrives after the mutation; it must not settle with S1's stale result.
    let secondSettled = false
    const secondQuery = cache.getSnapshot({ key: 'k1', rootPath: '/repo', scan }).then((snap) => {
      secondSettled = true
      return snap
    })

    // Resolve S1 with pre-mutation files.
    resolvers[0]?.(['src/a.ts'])
    const firstResult = await firstQuery
    expect(firstResult.paths).toEqual(['src/a.ts'])
    await Promise.resolve()
    await Promise.resolve()
    expect(secondSettled).toBe(false)
    expect(scan).toHaveBeenCalledTimes(2)

    // Resolve S2 with the newly created file: Q receives the fresh snapshot.
    resolvers[1]?.(['src/a.ts', 'src/added-mid-scan.ts'])
    const secondResult = await secondQuery
    expect(secondResult.paths).toEqual(['src/a.ts', 'src/added-mid-scan.ts'])
  })

  it('re-fetches a fresh scan even when an entry is LRU-evicted mid-scan before requiredVersion (#1-r5)', async () => {
    const cache = new QuickOpenFileInventoryCache({
      maxEntries: 1,
      hasCoveringWatchRoot: () => true,
      now: () => Date.now()
    })
    const resolvers: ((paths: string[]) => void)[] = []
    const scan1 = vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          resolvers.push(resolve)
        })
    )

    // Cold scan S1 starts before a mutation.
    const firstQuery = cache.getSnapshot({ key: 'k1', rootPath: '/repo-1', scan: scan1 })
    expect(scan1).toHaveBeenCalledTimes(1)

    // Mutation advances version while S1 is still running.
    cache.invalidateForWatchEvents('/repo-1', [
      { kind: 'create', absolutePath: '/repo-1/src/after-evict.ts' }
    ])

    // Query Q arrives after mutation and joins S1.
    let secondSettled = false
    const secondQuery = cache
      .getSnapshot({ key: 'k1', rootPath: '/repo-1', scan: scan1 })
      .then((snap) => {
        secondSettled = true
        return snap
      })

    // LRU-evict k1 while S1 is still in flight.
    await cache.getSnapshot({
      key: 'k2',
      rootPath: '/repo-2',
      scan: async () => ['other.ts']
    })

    // S1 finishes with pre-mutation files: Q must not return S1's stale result even though k1 was evicted.
    resolvers[0]?.(['src/a.ts'])
    expect((await firstQuery).paths).toEqual(['src/a.ts'])
    await Promise.resolve()
    await Promise.resolve()
    expect(secondSettled).toBe(false)
    expect(scan1).toHaveBeenCalledTimes(2)

    // S2 finishes on the recreated entry with the newly created file.
    resolvers[1]?.(['src/a.ts', 'src/after-evict.ts'])
    expect((await secondQuery).paths).toEqual(['src/a.ts', 'src/after-evict.ts'])
  })

  it('keeps 30s TTL for snapshots built before a watcher started until the next watched scan (#4)', async () => {
    let now = 1_000
    let hasWatch = false
    const cache = new QuickOpenFileInventoryCache({
      hasCoveringWatchRoot: () => hasWatch,
      unwatchedTtlMs: 30_000,
      watchedSafetyTtlMs: 300_000,
      now: () => now
    })
    let version = 1
    const scan = vi.fn(async () => [`src/v${version}.ts`])

    // Snapshot built while unwatched.
    await cache.getSnapshot({ key: 'k1', rootPath: '/repo', scan })
    expect(scan).toHaveBeenCalledTimes(1)

    // Watcher starts later, but the existing snapshot must still expire after 30s.
    hasWatch = true
    version = 2
    now += 35_000
    const refreshed = await cache.getSnapshot({ key: 'k1', rootPath: '/repo', scan })
    expect(scan).toHaveBeenCalledTimes(2)
    expect(refreshed.paths).toEqual(['src/v2.ts'])

    // Now that the snapshot was built under a covering watcher, 35s later it stays valid.
    now += 35_000
    const cached = await cache.getSnapshot({ key: 'k1', rootPath: '/repo', scan })
    expect(scan).toHaveBeenCalledTimes(2)
    expect(cached.paths).toEqual(['src/v2.ts'])
  })

  it('remembers capacity overflow until watcher invalidation or TTL expiry without rescanning each keystroke (#5)', async () => {
    let now = 1_000
    const cache = new QuickOpenFileInventoryCache({
      hasCoveringWatchRoot: () => true,
      watchedSafetyTtlMs: 300_000,
      now: () => now
    })
    let oversized = true
    const scan = vi.fn(async () => {
      if (oversized) {
        throw new FileInventoryCapacityError()
      }
      return ['src/recovered.ts']
    })

    // First query hits capacity overflow.
    await expect(
      cache.getSnapshot({ key: 'k-big', rootPath: '/big', scan })
    ).rejects.toBeInstanceOf(FileInventoryCapacityError)
    expect(scan).toHaveBeenCalledTimes(1)

    // Subsequent keystrokes fail fast with FileInventoryCapacityError without rescanning.
    await expect(
      cache.getSnapshot({ key: 'k-big', rootPath: '/big', scan })
    ).rejects.toBeInstanceOf(FileInventoryCapacityError)
    await expect(
      cache.getSnapshot({ key: 'k-big', rootPath: '/big', scan })
    ).rejects.toBeInstanceOf(FileInventoryCapacityError)
    expect(scan).toHaveBeenCalledTimes(1)

    // Watcher invalidation does not blindly rescan in background, but lets the next query retry.
    oversized = false
    cache.invalidateForWatchEvents('/big', [{ kind: 'delete', absolutePath: '/big/huge.bin' }])
    await vi.advanceTimersByTimeAsync(500)
    expect(scan).toHaveBeenCalledTimes(1)

    const recovered = await cache.getSnapshot({ key: 'k-big', rootPath: '/big', scan })
    expect(scan).toHaveBeenCalledTimes(2)
    expect(recovered.paths).toEqual(['src/recovered.ts'])

    // TTL expiration also re-tests an oversized entry when unwatched/expired.
    oversized = true
    cache.invalidateForWatchEvents('/big', [{ kind: 'create', absolutePath: '/big/huge2.bin' }])
    await expect(
      cache.getSnapshot({ key: 'k-big', rootPath: '/big', scan })
    ).rejects.toBeInstanceOf(FileInventoryCapacityError)
    expect(scan).toHaveBeenCalledTimes(3)
    oversized = false
    now += 305_000
    const afterTtl = await cache.getSnapshot({ key: 'k-big', rootPath: '/big', scan })
    expect(scan).toHaveBeenCalledTimes(4)
    expect(afterTtl.paths).toEqual(['src/recovered.ts'])
  })
})

describe('RPC contract, bounded listRuntimeFiles (#4), WSL watcher unregistration, terminal lazy dispose (#8)', () => {
  let workspaceDir: string

  beforeEach(async () => {
    workspaceDir = await mkdtemp(join(tmpdir(), 'qo-reg-'))
    await mkdir(join(workspaceDir, '.git'), { recursive: true })
    await mkdir(join(workspaceDir, 'src'), { recursive: true })
    await mkdir(join(workspaceDir, 'build-ignored'), { recursive: true })
    await writeFile(join(workspaceDir, '.gitignore'), 'build-ignored/\n')
    for (let i = 0; i < 4; i += 1) {
      await writeFile(join(workspaceDir, 'src', `source-${i}.ts`), `export const x = ${i}\n`)
    }
    for (let i = 0; i < 20; i += 1) {
      await writeFile(
        join(workspaceDir, 'build-ignored', `artifact-${i}.js`),
        `console.log(${i})\n`
      )
    }
  })

  afterEach(async () => {
    await rm(workspaceDir, { recursive: true, force: true })
  })

  function createHost(): RuntimeFileSearchHost {
    const store = new Store({
      serializedState: JSON.stringify({ settings: { workspaceDir } })
    })
    return {
      requireStore: () => store,
      resolveRuntimeFileTarget: async () => ({
        worktree: {
          id: 'wt-1',
          repoId: 'repo-1',
          path: workspaceDir,
          head: 'abc123',
          branch: 'refs/heads/main',
          isBare: false,
          isMainWorktree: true,
          displayName: 'Workspace',
          comment: '',
          linkedIssue: null,
          linkedPR: null,
          linkedLinearIssue: null,
          isArchived: false,
          isUnread: false,
          isPinned: false,
          sortOrder: 0,
          lastActivityAt: 0,
          git: {
            path: workspaceDir,
            head: 'abc123',
            branch: 'refs/heads/main',
            isBare: false,
            isMainWorktree: true
          }
        },
        executionHostId: 'local'
      })
    }
  }

  it('validates empty-query browse params, keeps limit: 1 probe empty, and reports true totalCount (#10)', async () => {
    const browseParams = FilePathSearch.parse({
      worktree: 'wt-1',
      query: '',
      limit: 32,
      mode: 'quick-open'
    })
    const probeParams = FilePathSearch.parse({
      worktree: 'wt-1',
      query: '',
      limit: 1,
      mode: 'quick-open'
    })

    const fileSearch = new RuntimeFileSearch(createHost())
    try {
      const probeResult = await fileSearch.searchQuickOpenFilePaths(
        probeParams.worktree,
        probeParams.query,
        probeParams.limit
      )
      expect(probeResult.files).toEqual([])
      expect(probeResult.quickOpenSearchVersion).toBeGreaterThanOrEqual(3)

      const browseResult = await fileSearch.searchQuickOpenFilePaths(
        browseParams.worktree,
        browseParams.query,
        browseParams.limit
      )
      expect(browseResult.files.length).toBeGreaterThan(0)
      expect(browseResult.files.length).toBeLessThanOrEqual(32)

      // 4 source-*.ts files exist; limit: 2 must return 2 files with exact totalCount: 4.
      const limited = await fileSearch.searchQuickOpenFilePaths('wt-1', 'source', 2)
      expect(limited.files.length).toBe(2)
      expect(limited.totalCount).toBe(4)
      expect(limited.truncated).toBe(true)
    } finally {
      fileSearch.dispose()
    }
  })

  it('keeps listRuntimeFiles bounded with non-ignored priority ahead of ignored artifacts (#4)', async () => {
    const fileSearch = new RuntimeFileSearch(createHost())
    try {
      const listed = await fileSearch.listRuntimeFiles('wt-1', { maxResults: 8 })
      expect(listed.length).toBe(8)
      for (let i = 0; i < 4; i += 1) {
        expect(listed).toContain(`src/source-${i}.ts`)
      }
    } finally {
      fileSearch.dispose()
    }

    const store = new Store({
      serializedState: JSON.stringify({ settings: { workspaceDir } })
    })
    const directListed = await listQuickOpenFiles(workspaceDir, store, undefined, undefined, 8)
    expect(directListed.length).toBe(8)
  })

  it('unregisters mixed-case WSL UNC watched roots cleanly', () => {
    const wslRoot = '//wsl.localhost/Ubuntu/home/User/ProjectRepo'
    registerRuntimeWatchedRoot(wslRoot)
    expect(hasCoveringRuntimeWatchRoot(wslRoot)).toBe(true)
    unregisterRuntimeWatchedRoot(wslRoot)
    expect(hasCoveringRuntimeWatchRoot(wslRoot)).toBe(false)
  })

  it('treats LazyRuntimeFileSearch.disposeFileSearch as terminal without recreating (#8)', async () => {
    const lazy = new LazyRuntimeFileSearch(createHost())
    const result = await lazy.searchQuickOpenFilePaths('wt-1', 'source-0', 10)
    expect(result.files.some((entry) => entry.relativePath === 'src/source-0.ts')).toBe(true)
    lazy.disposeFileSearch()
    await expect(lazy.searchQuickOpenFilePaths('wt-1', 'source-0', 10)).rejects.toThrow(/disposed/i)
  })
})
