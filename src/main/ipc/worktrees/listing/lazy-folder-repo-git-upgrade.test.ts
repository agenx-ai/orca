import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Store } from '../../../persistence/loading-store/store'
import { wakeFolderRepoGitUpgradeWatch } from './folder-repo-git-upgrade-wake'

const { startFolderRepoGitUpgradeWatch, stopFolderRepoGitUpgradeWatch } = vi.hoisted(() => ({
  startFolderRepoGitUpgradeWatch: vi.fn(),
  stopFolderRepoGitUpgradeWatch: vi.fn()
}))

vi.mock('./folder-repo-git-upgrade', () => ({
  startFolderRepoGitUpgradeWatch,
  stopFolderRepoGitUpgradeWatch
}))

function createMockStore(initialAutoUpgrade?: boolean, repoOverrides?: Partial<Repo>) {
  let autoUpgradeFolderToGit = initialAutoUpgrade
  const listeners = new Set<(updates: Partial<GlobalSettings>) => void>()
  const repo: Repo = {
    id: 'folder-repo',
    path: '/projects/notes',
    displayName: 'notes',
    badgeColor: '#000000',
    addedAt: 0,
    kind: 'folder',
    ...repoOverrides
  }
  const getRepos = vi.fn(() => [repo])
  const store = {
    getRepos,
    getSettings: () => (autoUpgradeFolderToGit === undefined ? {} : { autoUpgradeFolderToGit }),
    onSettingsChanged: (listener: (updates: Partial<GlobalSettings>) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the lazy loader only reads repos, settings, and settings subscriptions.
    store: store as unknown as Store,
    getRepos,
    listenerCount: () => listeners.size,
    setAutoUpgrade(next: boolean) {
      autoUpgradeFolderToGit = next
      for (const listener of listeners) {
        listener({ autoUpgradeFolderToGit: next })
      }
    }
  }
}

describe('lazy folder repo git upgrade watch', () => {
  afterEach(async () => {
    const mod = await import('./lazy-folder-repo-git-upgrade')
    mod.stopLazyFolderRepoGitUpgradeWatch()
    vi.resetModules()
    startFolderRepoGitUpgradeWatch.mockReset()
    stopFolderRepoGitUpgradeWatch.mockReset()
    vi.useRealTimers()
  })

  it('does not hand a window that closed before a headless start to the loaded watch', async () => {
    vi.useFakeTimers()
    const { startLazyFolderRepoGitUpgradeWatch } = await import('./lazy-folder-repo-git-upgrade')
    const { store } = createMockStore(true)
    let destroyed = false
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the lazy loader only checks isDestroyed.
    const window = { isDestroyed: () => destroyed } as unknown as BrowserWindow

    startLazyFolderRepoGitUpgradeWatch(store, window)
    await vi.advanceTimersByTimeAsync(2_000)
    await vi.waitFor(() => expect(startFolderRepoGitUpgradeWatch).toHaveBeenCalledTimes(1))

    destroyed = true
    startLazyFolderRepoGitUpgradeWatch(store, null)

    expect(startFolderRepoGitUpgradeWatch).toHaveBeenLastCalledWith(store, null, { headless: true })
  })

  it('never polls, loads, or wakes when autoUpgradeFolderToGit is false or omitted', async () => {
    vi.useFakeTimers()
    const { startLazyFolderRepoGitUpgradeWatch } = await import('./lazy-folder-repo-git-upgrade')
    const { store, getRepos } = createMockStore(false)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the lazy loader only checks isDestroyed.
    const window = { isDestroyed: () => false } as unknown as BrowserWindow

    startLazyFolderRepoGitUpgradeWatch(store, window)
    wakeFolderRepoGitUpgradeWatch()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(getRepos).not.toHaveBeenCalled()
    expect(startFolderRepoGitUpgradeWatch).not.toHaveBeenCalled()

    const omitted = createMockStore(undefined)
    startLazyFolderRepoGitUpgradeWatch(omitted.store, null)
    wakeFolderRepoGitUpgradeWatch()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(omitted.getRepos).not.toHaveBeenCalled()
    expect(startFolderRepoGitUpgradeWatch).not.toHaveBeenCalled()
  })

  it('hot-starts on false -> true, stops on true -> false, and resumes on re-enable', async () => {
    vi.useFakeTimers()
    const { startLazyFolderRepoGitUpgradeWatch } = await import('./lazy-folder-repo-git-upgrade')
    const mock = createMockStore(false)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the lazy loader only checks isDestroyed.
    const window = { isDestroyed: () => false } as unknown as BrowserWindow

    startLazyFolderRepoGitUpgradeWatch(mock.store, window)
    expect(startFolderRepoGitUpgradeWatch).not.toHaveBeenCalled()

    mock.setAutoUpgrade(true)
    await vi.waitFor(() => expect(startFolderRepoGitUpgradeWatch).toHaveBeenCalledTimes(1))
    expect(startFolderRepoGitUpgradeWatch).toHaveBeenLastCalledWith(mock.store, window, {
      headless: false
    })

    mock.setAutoUpgrade(false)
    expect(stopFolderRepoGitUpgradeWatch).toHaveBeenCalledTimes(1)
    wakeFolderRepoGitUpgradeWatch()
    expect(startFolderRepoGitUpgradeWatch).toHaveBeenCalledTimes(1)

    mock.setAutoUpgrade(true)
    expect(startFolderRepoGitUpgradeWatch).toHaveBeenCalledTimes(2)
  })

  it('unsubscribes settings listener cleanly on stop and does not duplicate on re-start', async () => {
    const { startLazyFolderRepoGitUpgradeWatch, stopLazyFolderRepoGitUpgradeWatch } =
      await import('./lazy-folder-repo-git-upgrade')
    const mock = createMockStore(false)

    startLazyFolderRepoGitUpgradeWatch(mock.store, null)
    startLazyFolderRepoGitUpgradeWatch(mock.store, null)
    expect(mock.listenerCount()).toBe(1)

    stopLazyFolderRepoGitUpgradeWatch()
    expect(mock.listenerCount()).toBe(0)

    mock.setAutoUpgrade(true)
    expect(startFolderRepoGitUpgradeWatch).not.toHaveBeenCalled()
  })

  it('excludes folder repos downgraded from Git (hadGitWorktreeCatalog) even when autoUpgradeFolderToGit is true', async () => {
    vi.useFakeTimers()
    const { isFolderRepoGitUpgradeCandidate, startLazyFolderRepoGitUpgradeWatch } =
      await import('./lazy-folder-repo-git-upgrade')
    const plainFolderRepo: Repo = {
      id: 'plain-folder',
      path: '/projects/plain',
      displayName: 'plain',
      badgeColor: '#000000',
      addedAt: 0,
      kind: 'folder'
    }
    const downgradedRepo: Repo = {
      ...plainFolderRepo,
      id: 'downgraded-folder',
      path: '/projects/downgraded',
      hadGitWorktreeCatalog: true
    }

    expect(isFolderRepoGitUpgradeCandidate(plainFolderRepo)).toBe(true)
    expect(isFolderRepoGitUpgradeCandidate(downgradedRepo)).toBe(false)

    const { store, getRepos } = createMockStore(true, { hadGitWorktreeCatalog: true })
    startLazyFolderRepoGitUpgradeWatch(store, null)
    await vi.advanceTimersByTimeAsync(2_000)

    expect(getRepos).toHaveBeenCalled()
    expect(startFolderRepoGitUpgradeWatch).not.toHaveBeenCalled()
  })
})
