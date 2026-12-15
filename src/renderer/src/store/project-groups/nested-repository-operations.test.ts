// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { createTestStore } from '../testing/app-store-test-fixture'
import { TEST_REPO } from '../repos/repo.test-fixture'
import { markSavedHostCatalogRow } from '../repos/saved-host-catalog-rows'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('nested repository import', () => {
  it('shows why importing repositories failed without Electron’s IPC wrapper', async () => {
    vi.stubGlobal('api', {
      projectGroups: {
        importNested: vi
          .fn()
          .mockRejectedValue(
            new Error(
              "Error invoking remote method 'projectGroups:importNested': Error: ENOENT: no such file or directory"
            )
          )
      }
    })
    const toastError = vi.spyOn(toast, 'error')

    const result = await createTestStore()
      .getState()
      .importNestedRepos({
        parentPath: '/repo',
        groupName: 'Group',
        projectPaths: ['/repo/a'],
        runtimeEnvironmentId: null,
        mode: 'project'
      })

    expect(result).toBeNull()
    expect(toastError).toHaveBeenCalledWith(expect.any(String), {
      description: 'ENOENT: no such file or directory'
    })
  })

  it('keeps unrelated saved catalog rows when applying a partial group move result', async () => {
    const store = createTestStore()
    const endpointRepo = { ...TEST_REPO, connectionId: 'ssh-1' }
    const unrelatedRepo = { ...endpointRepo, id: 'unrelated', path: '/unrelated' }
    markSavedHostCatalogRow(unrelatedRepo)
    const refreshSuperseded = async (): Promise<void> => {}
    store.setState({
      repos: [unrelatedRepo],
      fetchProjectGroups: refreshSuperseded,
      fetchFolderWorkspaces: refreshSuperseded,
      fetchRepos: refreshSuperseded
    })
    vi.stubGlobal('api', {
      projectGroups: {
        importNested: async () => ({
          projects: [{ path: TEST_REPO.path, projectId: TEST_REPO.id, status: 'imported' }],
          importedCount: 1,
          alreadyKnownCount: 0,
          failedCount: 0
        }),
        moveProject: async () => ({ ...endpointRepo, projectGroupId: 'target-group' })
      }
    })

    await store.getState().importNestedRepos({
      parentPath: '/',
      groupName: '',
      projectPaths: [TEST_REPO.path],
      connectionId: 'ssh-1',
      runtimeEnvironmentId: null,
      mode: 'group',
      projectGroupId: 'target-group'
    })

    expect(store.getState().repos).toMatchObject([
      { id: 'unrelated', connectionId: 'ssh-1' },
      { id: 'repo1', connectionId: 'ssh-1', projectGroupId: 'target-group' }
    ])
  })
})
