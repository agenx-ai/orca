import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FolderNestedRepoScanResult } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import type * as ClientModule from '@/runtime/source-control/folder-repos/folder-repos-client'

const client = vi.hoisted(() => ({
  getFolderReposSettings: vi.fn(),
  scanFolderNestedRepos: vi.fn()
}))
vi.mock('@/runtime/source-control/folder-repos/folder-repos-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ClientModule>()),
  ...client
}))

import {
  folderReposRootKey,
  folderReposScanResultToShow,
  loadFolderRepos,
  peekFolderRepos
} from './folder-repos-cache'

function scanResult(folderPath: string, repo: string): FolderNestedRepoScanResult {
  return {
    folderPath,
    repos: [{ relativePath: repo, displayName: repo, depth: 1, branch: 'main' }],
    truncated: false,
    timedOut: false,
    stopped: false,
    durationMs: 1,
    maxDepth: 1,
    maxRepos: 10,
    settingsFingerprint: 'fp',
    settingsError: false,
    autorefresh: true,
    autofetch: false,
    autofetchPeriod: 180
  }
}

beforeEach(() => {
  client.getFolderReposSettings.mockReset()
  client.scanFolderNestedRepos.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

it('retains the complete cache entry when a forced scan times out', async () => {
  const target = { kind: 'local' } as const
  const rootKey = folderReposRootKey('local', '/home/u/complete')
  const args = { rootKey, target, folderWorktree: 'folder:complete' }
  client.getFolderReposSettings.mockResolvedValue({
    fingerprint: 'fp',
    folderPath: '/home/u/complete'
  })
  const complete = scanResult('/home/u/complete', 'complete')
  client.scanFolderNestedRepos.mockResolvedValueOnce(complete)
  await loadFolderRepos(args)
  const cached = peekFolderRepos(rootKey)
  client.scanFolderNestedRepos.mockResolvedValueOnce({ ...complete, repos: [], timedOut: true })

  const { result } = await loadFolderRepos({ ...args, force: true })
  expect(folderReposScanResultToShow(result, cached?.result)).toMatchObject({
    timedOut: true,
    repos: [{ relativePath: 'complete' }]
  })
  expect(peekFolderRepos(rootKey)?.result.repos.map((repo) => repo.relativePath)).toEqual([
    'complete'
  ])
  expect(peekFolderRepos(rootKey)).toBe(cached)
})

it('keeps the complete cache entry and visible list when a forced rescan fails on the host', async () => {
  const target = { kind: 'local' } as const
  const rootKey = folderReposRootKey('local', '/home/u/host-error')
  const args = { rootKey, target, folderWorktree: 'folder:error' }
  client.getFolderReposSettings.mockResolvedValue({
    fingerprint: 'fp',
    folderPath: '/home/u/host-error'
  })
  const complete = scanResult('/home/u/host-error', 'complete')
  client.scanFolderNestedRepos.mockResolvedValueOnce(complete)
  await loadFolderRepos(args)
  const cached = peekFolderRepos(rootKey)
  client.scanFolderNestedRepos.mockRejectedValueOnce(new Error('host offline'))

  await expect(loadFolderRepos({ ...args, force: true })).rejects.toThrow('host offline')
  expect(peekFolderRepos(rootKey)).toBe(cached)
  expect(peekFolderRepos(rootKey)?.result.repos.map((repo) => repo.relativePath)).toEqual([
    'complete'
  ])
})

it('keeps the complete cached list visible when a forced rescan stops partway', async () => {
  const target = { kind: 'local' } as const
  const rootKey = folderReposRootKey('local', '/home/u/stopped')
  const args = { rootKey, target, folderWorktree: 'folder:stopped' }
  client.getFolderReposSettings.mockResolvedValue({
    fingerprint: 'fp',
    folderPath: '/home/u/stopped'
  })
  const complete = scanResult('/home/u/stopped', 'complete')
  client.scanFolderNestedRepos.mockResolvedValueOnce(complete)
  await loadFolderRepos(args)
  const cached = peekFolderRepos(rootKey)
  client.scanFolderNestedRepos.mockResolvedValueOnce({ ...complete, repos: [], stopped: true })

  const { result } = await loadFolderRepos({ ...args, force: true })
  expect(folderReposScanResultToShow(result, peekFolderRepos(rootKey)?.result)).toMatchObject({
    stopped: true,
    timedOut: false,
    repos: [{ relativePath: 'complete' }]
  })
  expect(peekFolderRepos(rootKey)).toBe(cached)
  expect(peekFolderRepos(rootKey)?.result.repos.map((repo) => repo.relativePath)).toEqual([
    'complete'
  ])
})

it('returns a marked partial result on a cold scan without caching it', async () => {
  const target = { kind: 'local' } as const
  const rootKey = folderReposRootKey('local', '/home/u/cold')
  client.getFolderReposSettings.mockResolvedValue({ fingerprint: 'fp' })
  client.scanFolderNestedRepos.mockResolvedValue({
    ...scanResult('/home/u/cold', 'partial'),
    timedOut: true
  })
  const { result } = await loadFolderRepos({ rootKey, target, folderWorktree: 'folder:cold' })
  expect(folderReposScanResultToShow(result)).toMatchObject({
    timedOut: true,
    repos: [{ relativePath: 'partial' }]
  })
  expect(peekFolderRepos(rootKey)).toBeUndefined()
})

it.each(['stop', 'timeout'] as const)('ends a hung settings preflight on %s', async (outcome) => {
  vi.useFakeTimers()
  const controller = new AbortController()
  const settings = Promise.withResolvers<{ fingerprint: string }>()
  client.getFolderReposSettings.mockReturnValue(settings.promise)
  const load = loadFolderRepos({
    rootKey: `preflight-${outcome}`,
    target: { kind: 'local' },
    folderWorktree: 'folder:slow',
    options: { timeoutMs: 1_000 },
    signal: controller.signal
  })
  const checked = expect(load).rejects.toThrow(outcome === 'stop' ? 'stopped' : 'timed out')
  try {
    if (outcome === 'stop') {
      controller.abort(new Error('stopped'))
    } else {
      await vi.advanceTimersByTimeAsync(1_000)
    }
    await checked
  } finally {
    settings.resolve({ fingerprint: 'fp' })
  }
  expect(client.scanFolderNestedRepos).not.toHaveBeenCalled()
})

it('passes only the remaining settings preflight budget to the host scan', async () => {
  vi.useFakeTimers()
  const settings = Promise.withResolvers<{ fingerprint: string }>()
  client.getFolderReposSettings.mockReturnValue(settings.promise)
  client.scanFolderNestedRepos.mockImplementation(
    async (_target, _folder, _options, _scanId, preflight) => {
      expect(preflight.startScan()).toBe(1_200)
      return scanResult('/home/u/budget', 'repo')
    }
  )
  const scan = loadFolderRepos({
    rootKey: 'budget',
    target: { kind: 'local' },
    folderWorktree: 'folder:budget',
    options: { timeoutMs: 2_000 }
  })
  await vi.advanceTimersByTimeAsync(800)
  settings.resolve({ fingerprint: 'fp' })
  await expect(scan).resolves.toMatchObject({ result: { timedOut: false } })
})

describe('folder repos cache identity', () => {
  it('keeps NFC and NFD spellings of a Linux folder distinct', () => {
    expect(folderReposRootKey('ssh:h', '/srv/caf\u00e9')).not.toBe(
      folderReposRootKey('ssh:h', '/srv/cafe\u0301')
    )
  })

  it('rescans when the root key now resolves to a different real folder', async () => {
    const target = { kind: 'local' } as const
    const rootKey = folderReposRootKey('local', '/home/u/link')
    client.getFolderReposSettings.mockResolvedValueOnce({
      fingerprint: 'fp',
      error: false,
      folderPath: '/data/one'
    })
    client.scanFolderNestedRepos.mockResolvedValueOnce(scanResult('/data/one', 'aaa'))
    await loadFolderRepos({ rootKey, target, folderWorktree: 'folder:f1' })

    client.getFolderReposSettings.mockResolvedValueOnce({
      fingerprint: 'fp',
      error: false,
      folderPath: '/data/two'
    })
    client.scanFolderNestedRepos.mockResolvedValueOnce(scanResult('/data/two', 'bbb'))
    const loaded = await loadFolderRepos({ rootKey, target, folderWorktree: 'folder:f1' })

    expect(loaded.result.repos.map((repo) => repo.relativePath)).toEqual(['bbb'])
  })

  it('drops the other root list before a failed rescan can fall back to it', async () => {
    const target = { kind: 'local' } as const
    const rootKey = folderReposRootKey('local', '/home/u/moved')
    client.getFolderReposSettings.mockResolvedValueOnce({
      fingerprint: 'fp',
      error: false,
      folderPath: '/data/one'
    })
    client.scanFolderNestedRepos.mockResolvedValueOnce(scanResult('/data/one', 'aaa'))
    await loadFolderRepos({ rootKey, target, folderWorktree: 'folder:f2' })

    client.getFolderReposSettings.mockResolvedValueOnce({
      fingerprint: 'fp',
      error: false,
      folderPath: '/data/two'
    })
    client.scanFolderNestedRepos.mockRejectedValueOnce(new Error('offline'))
    const onRootChecked = vi.fn()
    await expect(
      loadFolderRepos({ rootKey, target, folderWorktree: 'folder:f2', onRootChecked })
    ).rejects.toThrow('offline')

    expect(onRootChecked).toHaveBeenCalledWith(false, {
      fingerprint: 'fp',
      folderPath: '/data/two'
    })
    expect(peekFolderRepos(rootKey)).toBeUndefined()
  })

  it('reuses the cached scan for an older host whose settings omit the real root', async () => {
    const target = { kind: 'local' } as const
    const rootKey = folderReposRootKey('local', '/home/u/old-host')
    client.getFolderReposSettings.mockResolvedValue({ fingerprint: 'fp', error: false })
    client.scanFolderNestedRepos.mockResolvedValueOnce(scanResult('/data/old', 'aaa'))
    await loadFolderRepos({ rootKey, target, folderWorktree: 'folder:f3' })
    const loaded = await loadFolderRepos({ rootKey, target, folderWorktree: 'folder:f3' })

    expect(client.scanFolderNestedRepos).toHaveBeenCalledTimes(1)
    expect(loaded.result.repos.map((repo) => repo.relativePath)).toEqual(['aaa'])
  })

  it('folds WSL share aliases and distro case but keeps the Linux tail exact', () => {
    expect(folderReposRootKey('local', '\\\\wsl$\\Ubuntu\\home\\u\\Proj')).toBe(
      folderReposRootKey('local', '//wsl.localhost/ubuntu/home/u/Proj')
    )
    expect(folderReposRootKey('local', '\\\\wsl.localhost\\Ubuntu\\home\\u\\Proj')).not.toBe(
      folderReposRootKey('local', '\\\\wsl.localhost\\Ubuntu\\home\\u\\proj')
    )
  })
})
