import { describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../shared/repository/repo-types'
import { RepoUpdatePersistenceOperations } from './repo-update-operations'
import { RuntimeRepositorySettingsController } from '../../runtime/repositories/runtime-repository-settings-controller'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'

function createGitRepo(overrides: Partial<Repo> = {}): Repo {
  return {
    id: 'repo-1',
    path: '/projects/workspace',
    displayName: 'workspace',
    badgeColor: '#000000',
    addedAt: 0,
    kind: 'git',
    folderUpgradeGitRootPath: '/projects/workspace',
    ...overrides
  }
}

describe('repo kind update persistence and notifications', () => {
  it('clears folderUpgradeGitRootPath and marks hadGitWorktreeCatalog when converting git -> folder', () => {
    const repo = createGitRepo()
    const ops = new RepoUpdatePersistenceOperations({
      state: { repos: [repo], projectGroups: [], worktreeMeta: {} },
      bumpLocalWorktreeScanGeneration: vi.fn(),
      syncProjectHostSetupCompatibilityState: vi.fn(),
      scheduleSave: vi.fn(),
      hydrateRepo: (row) => ({ ...row })
    })

    const updated = ops.updateRepo(repo, { kind: 'folder' })

    expect(updated?.kind).toBe('folder')
    expect(updated?.hadGitWorktreeCatalog).toBe(true)
    expect(updated?.folderUpgradeGitRootPath).toBeUndefined()
    expect('folderUpgradeGitRootPath' in repo).toBe(false)
  })

  it('invalidates worktree scan and broadcasts worktrees changed when kind changes via RuntimeRepositorySettingsController', async () => {
    const repo = createGitRepo()
    const ops = new RepoUpdatePersistenceOperations({
      state: { repos: [repo], projectGroups: [], worktreeMeta: {} },
      bumpLocalWorktreeScanGeneration: vi.fn(),
      syncProjectHostSetupCompatibilityState: vi.fn(),
      scheduleSave: vi.fn(),
      hydrateRepo: (row) => ({ ...row })
    })
    const invalidateResolvedWorktrees = vi.fn()
    const invalidateWorktreeScan = vi.fn()
    const notifyReposChanged = vi.fn()
    const notifyWorktreesChanged = vi.fn()

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a kind update calls only getRepoForHost and updateRepo.
    const store = {
      getRepoForHost: () => repo,
      updateRepo: (target: Repo, updates: Parameters<typeof ops.updateRepo>[1]) =>
        ops.updateRepo(target, updates)
    } as unknown as RuntimeStore

    const controller = new RuntimeRepositorySettingsController({
      getStore: () => store,
      resolveRepo: async () => repo,
      forgetTerminalTopology: vi.fn(),
      invalidateResolvedWorktrees,
      invalidateWorktreeScan,
      notifyReposChanged,
      notifyWorktreesChanged
    })

    const updated = await controller.update(`id:${repo.id}`, { kind: 'folder' })

    expect(updated.kind).toBe('folder')
    expect(updated.folderUpgradeGitRootPath).toBeUndefined()
    expect(invalidateResolvedWorktrees).toHaveBeenCalledTimes(1)
    expect(invalidateWorktreeScan).toHaveBeenCalledWith(repo.id)
    expect(notifyReposChanged).toHaveBeenCalledTimes(1)
    expect(notifyWorktreesChanged).toHaveBeenCalledWith(repo.id, { invalidateGitScans: true })
  })
})
