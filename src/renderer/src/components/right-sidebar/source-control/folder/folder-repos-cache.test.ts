import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FolderNestedRepoScanResult } from '../../../../../../shared/folder-workspaces/folder-nested-git'

const client = vi.hoisted(() => ({
  getFolderReposSettings: vi.fn(),
  scanFolderNestedRepos: vi.fn()
}))
vi.mock('@/runtime/source-control/folder-repos/folder-repos-client', () => client)

import { folderReposRootKey, loadFolderRepos, peekFolderRepos } from './folder-repos-cache'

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

    expect(onRootChecked).toHaveBeenCalledWith(false)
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
