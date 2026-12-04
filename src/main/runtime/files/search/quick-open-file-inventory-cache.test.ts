import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { QuickOpenFileInventoryCache } from './quick-open-file-inventory-cache'
import { RuntimeFileAccess } from '../file-access'
import { RuntimeFileSearch } from './file-search'
import {
  notifyRuntimeWatcherEvents,
  notifyRuntimeWatcherInterrupted,
  registerRuntimeWatchedRoot,
  unregisterRuntimeWatchedRoot
} from '../watch/runtime-watcher-event-observers'
import type { RuntimeFileCommandHost } from '../file-command-host'
import { Store } from '../../../persistence/loading-store/store'

describe('QuickOpenFileInventoryCache', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('serves subsequent lookups from cache without rescanning', async () => {
    const cache = new QuickOpenFileInventoryCache({
      hasCoveringWatchRoot: () => true,
      now: () => Date.now()
    })
    const scan = vi.fn(async () => ['src/a.ts', 'src/b.ts'])

    const first = await cache.getSnapshot({
      key: 'k1',
      rootPath: '/repo',
      requireIndexed: true,
      scan
    })
    const second = await cache.getSnapshot({
      key: 'k1',
      rootPath: '/repo',
      requireIndexed: true,
      scan
    })

    expect(scan).toHaveBeenCalledTimes(1)
    expect(first.paths).toEqual(['src/a.ts', 'src/b.ts'])
    expect(second.paths).toEqual(['src/a.ts', 'src/b.ts'])
    expect(second.indexedFiles?.length).toBe(2)
  })

  it('ignores update and .git events, invalidates on create/delete and rebuilds in background', async () => {
    const cache = new QuickOpenFileInventoryCache({
      hasCoveringWatchRoot: () => true,
      now: () => Date.now()
    })
    let version = 1
    const scan = vi.fn(async () => (version === 1 ? ['src/a.ts'] : ['src/a.ts', 'src/new.ts']))

    await cache.getSnapshot({
      key: 'k1',
      rootPath: '/repo',
      requireIndexed: true,
      scan
    })
    expect(scan).toHaveBeenCalledTimes(1)

    // Content updates and .git internal mutations do not invalidate path inventory.
    cache.invalidateForWatchEvents('/repo', [
      { kind: 'update', absolutePath: '/repo/src/a.ts' },
      { kind: 'create', absolutePath: '/repo/.git/index.lock' }
    ])
    await vi.advanceTimersByTimeAsync(500)
    expect(scan).toHaveBeenCalledTimes(1)

    // File creation invalidates and triggers a debounced background rebuild.
    version = 2
    cache.invalidateForWatchEvents('/repo', [{ kind: 'create', absolutePath: '/repo/src/new.ts' }])
    await vi.advanceTimersByTimeAsync(350)
    expect(scan).toHaveBeenCalledTimes(2)

    const refreshed = await cache.getSnapshot({
      key: 'k1',
      rootPath: '/repo',
      requireIndexed: true,
      scan
    })
    expect(refreshed.paths).toEqual(['src/a.ts', 'src/new.ts'])
    expect(scan).toHaveBeenCalledTimes(2)
  })

  it('invalidates and rebuilds on watcher interruption', async () => {
    const cache = new QuickOpenFileInventoryCache({
      hasCoveringWatchRoot: () => true,
      now: () => Date.now()
    })
    let version = 1
    const scan = vi.fn(async () => (version === 1 ? ['a.ts'] : ['a.ts', 'b.ts']))

    await cache.getSnapshot({
      key: 'k1',
      rootPath: '/repo',
      requireIndexed: false,
      scan
    })

    version = 2
    cache.invalidateForWatchInterruption('/repo')
    await vi.advanceTimersByTimeAsync(350)
    expect(scan).toHaveBeenCalledTimes(2)

    const next = await cache.getSnapshot({
      key: 'k1',
      rootPath: '/repo',
      requireIndexed: false,
      scan
    })
    expect(next.paths).toEqual(['a.ts', 'b.ts'])
  })

  it('shares a single in-flight cold scan across concurrent callers until completion', async () => {
    const cache = new QuickOpenFileInventoryCache({
      hasCoveringWatchRoot: () => true,
      now: () => Date.now()
    })
    const deferred: { resolve: ((paths: string[]) => void) | null } = { resolve: null }
    const scan = vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          deferred.resolve = resolve
        })
    )

    const firstPromise = cache.getSnapshot({
      key: 'k-cold',
      rootPath: '/repo',
      requireIndexed: true,
      scan
    })
    const secondPromise = cache.getSnapshot({
      key: 'k-cold',
      rootPath: '/repo',
      requireIndexed: true,
      scan
    })
    expect(scan).toHaveBeenCalledTimes(1)

    deferred.resolve?.(['src/early.ts', 'src/late.ts'])
    const [first, second] = await Promise.all([firstPromise, secondPromise])
    expect(first.paths).toEqual(['src/early.ts', 'src/late.ts'])
    expect(second.paths).toEqual(['src/early.ts', 'src/late.ts'])
    expect(second.indexedFiles?.length).toBe(2)
  })
})

describe('RuntimeFileSearch watcher invalidation & RuntimeFileAccess outside-workspace stat', () => {
  let workspaceDir: string
  let outsideDir: string

  beforeEach(async () => {
    workspaceDir = await mkdtemp(join(tmpdir(), 'qo-ws-'))
    outsideDir = await mkdtemp(join(tmpdir(), 'qo-out-'))
    await writeFile(join(workspaceDir, 'alpha.ts'), 'export const a = 1\n')
    await writeFile(join(outsideDir, 'outside.txt'), 'hello outside\n')
  })

  afterEach(async () => {
    unregisterRuntimeWatchedRoot(workspaceDir)
    await rm(workspaceDir, { recursive: true, force: true })
    await rm(outsideDir, { recursive: true, force: true })
  })

  function createHost(): Pick<
    RuntimeFileCommandHost,
    'requireStore' | 'resolveRuntimeFileTarget' | 'openFile' | 'openDiff'
  > {
    const store = new Store({
      serializedState: JSON.stringify({
        settings: { workspaceDir }
      })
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
      }),
      openFile: vi.fn(async () => undefined),
      openDiff: vi.fn(async () => undefined)
    }
  }

  it('refreshes RuntimeFileSearch cache after watcher create event', async () => {
    registerRuntimeWatchedRoot(workspaceDir)
    const fileSearch = new RuntimeFileSearch(createHost())
    try {
      const initial = await fileSearch.searchQuickOpenFilePaths('wt-1', 'beta', 32)
      expect(initial.files).toEqual([])

      const newFile = join(workspaceDir, 'beta.ts')
      await writeFile(newFile, 'export const b = 2\n')
      notifyRuntimeWatcherEvents(workspaceDir, [{ kind: 'create', absolutePath: newFile }])
      // ast-grep-ignore: test-no-real-time-wait -- wait for 300ms debounced watcher rebuild and real rg rescan
      await new Promise((resolve) => setTimeout(resolve, 400))

      const afterCreate = await fileSearch.searchQuickOpenFilePaths('wt-1', 'beta', 32)
      expect(afterCreate.files.map((item) => item.relativePath)).toContain('beta.ts')

      notifyRuntimeWatcherInterrupted(workspaceDir)
      // ast-grep-ignore: test-no-real-time-wait -- wait for 300ms debounced interruption rebuild and real rg rescan
      await new Promise((resolve) => setTimeout(resolve, 400))
      const afterInterrupt = await fileSearch.searchQuickOpenFilePaths('wt-1', 'alpha', 32)
      expect(afterInterrupt.files.map((item) => item.relativePath)).toContain('alpha.ts')
    } finally {
      fileSearch.dispose()
    }
  })

  it('stats outside-workspace absolute and ~ paths only when allowOutsideWorkspace is true', async () => {
    const access = new RuntimeFileAccess(createHost())
    const outsideFile = join(outsideDir, 'outside.txt')

    // Inside-workspace relative path works without allowOutsideWorkspace.
    const insideStat = await access.statRuntimeFile('wt-1', 'alpha.ts')
    expect(insideStat.isDirectory).toBe(false)

    // Outside-workspace path is rejected by default.
    await expect(access.statRuntimeFile('wt-1', outsideFile)).rejects.toThrow()

    // Outside-workspace path succeeds when allowOutsideWorkspace is enabled.
    const outsideStat = await access.statRuntimeFile('wt-1', outsideFile, {
      allowOutsideWorkspace: true
    })
    expect(outsideStat.isDirectory).toBe(false)
    expect(outsideStat.resolvedPath).toBe(outsideFile)

    // Home-relative (~/) path expands against host homedir when allowOutsideWorkspace is enabled.
    const homeDir = homedir()
    const homeTmp = await mkdtemp(join(homeDir, '.orca-qo-stat-test-'))
    try {
      const homeFile = join(homeTmp, 'note.txt')
      await writeFile(homeFile, 'home note\n')
      const relFromHome = relative(homeDir, homeFile).replace(/\\/g, '/')
      const tildeStat = await access.statRuntimeFile('wt-1', `~/${relFromHome}`, {
        allowOutsideWorkspace: true
      })
      expect(tildeStat.isDirectory).toBe(false)
      expect(tildeStat.resolvedPath).toBe(homeFile)
    } finally {
      await rm(homeTmp, { recursive: true, force: true })
    }
  })
})
