// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScmRepo } from './scm-repo-types'

type Mocks = {
  publishRepos: ReturnType<typeof vi.fn>
  scanArgs: Record<string, unknown> | null
  scan: Record<string, unknown>
  folderRoot: {
    root: unknown
    resolution: { folderWorkspace: null; owners: unknown[] }
  }
}

const mocks = vi.hoisted((): Mocks => {
  const result = {
    folderPath: '/folder',
    repos: [
      {
        relativePath: '.',
        displayName: 'folder-root',
        depth: 0,
        branch: 'main',
        refreshSettings: null
      },
      {
        relativePath: 'app',
        displayName: 'app',
        depth: 1,
        branch: 'main',
        refreshSettings: null
      }
    ],
    durationMs: 1,
    maxDepth: 5,
    maxRepos: 100,
    settingsFingerprint: 'fp',
    settingsError: false,
    autorefresh: true,
    autofetch: false,
    autofetchPeriod: 300,
    stopped: false,
    timedOut: false,
    truncated: false
  }
  const scan = {
    result,
    settingsVerified: true,
    loading: false,
    scanning: false,
    scanProgress: null,
    stopped: false,
    error: null,
    rescan: () => {},
    rescanVersion: 0,
    cancelScan: () => {},
    updateRepoBranch: () => {}
  }
  return {
    publishRepos: vi.fn(),
    scanArgs: null,
    scan,
    folderRoot: { root: null, resolution: { folderWorkspace: null, owners: [] } }
  }
})

const folderTarget = { kind: 'environment' as const, environmentId: 'env-old' }
const folder = {
  folderRepo: { id: 'folder-repo', path: '/folder', displayName: 'folder', connectionId: null },
  folderWorktree: { id: 'folder-wt' },
  folderPath: '/folder',
  executionHostId: 'local',
  target: folderTarget,
  directSsh: false
}
mocks.folderRoot.root = folder

vi.mock('@/store/index', () => {
  const state = {
    repos: [],
    runtimeEnvironments: [{ id: 'env-old', name: 'Old Host' }],
    gitStatusBranchByWorktree: {}
  }
  const subscribe = () => () => {}
  const useAppStore = Object.assign(
    (selector: (store: typeof state) => unknown) => selector(state),
    {
      getState: () => state,
      getInitialState: () => state,
      subscribe,
      subscribeKeys: subscribe
    }
  )
  return { useAppStore }
})
vi.mock('@/lib/source-control/scm-view/scm-view-store', () => ({
  selectScmScopeKey: () => 'scope:old-host',
  selectScmPersistKey: () => 'persist:old-host',
  useScmViewStore: (selector: (state: { publishRepos: typeof mocks.publishRepos }) => unknown) =>
    selector({ publishRepos: mocks.publishRepos })
}))
vi.mock('../../folder/use-runtime-target-capability', async () => {
  const capabilities =
    await import('../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities')
  return {
    useRuntimeTargetCapability: (_target: unknown, capability: string) =>
      capability === capabilities.FOLDER_REPOS_RUNTIME_CAPABILITY
  }
})
vi.mock('./use-scm-folder-root', () => ({
  useScmFolderRoot: () => mocks.folderRoot
}))
vi.mock('./use-scm-single-repo', () => ({
  useScmSingleRepoSource: () => ({ single: null, hostId: 'local' }),
  targetFromKey: (key: string) => key,
  targetKey: () => ''
}))
vi.mock('./use-scm-repo-reachable', () => ({ useScmHostReachable: () => true }))
vi.mock('../../folder/folder-repos-cache', () => ({
  folderReposRootKey: (hostId: string, path: string, includeRootRepo: boolean) =>
    `${hostId}\0${path}\0${includeRootRepo ? 'root' : 'noroot'}`
}))
vi.mock('../../folder/folder-nested-repo-scope', () => ({
  folderNestedRepoScope: ({ repo }: { repo: { relativePath: string; displayName: string } }) => ({
    worktreeId: `nested:folder-wt:${repo.relativePath}`,
    worktree: { id: `nested:folder-wt:${repo.relativePath}`, branch: 'main' },
    repo: {
      id: repo.relativePath,
      path: `/folder/${repo.relativePath}`,
      displayName: repo.displayName
    }
  })
}))
vi.mock('../../folder/use-folder-repos', () => ({
  useFolderReposScan: (args: Record<string, unknown>) => {
    mocks.scanArgs = args
    return mocks.scan
  }
}))
vi.mock('./scm-repo-list', () => ({
  buildScmRepoList: ({
    nested
  }: {
    nested: readonly {
      repo: { relativePath: string; displayName: string; depth: number; branch: string }
    }[]
  }): ScmRepo[] =>
    nested.map(({ repo }) => ({
      key: `local::${repo.relativePath}`,
      origin: 'nested',
      kind: 'repository',
      scope: null,
      worktreeId: `nested:folder-wt:${repo.relativePath}`,
      worktreePath: `/folder/${repo.relativePath}`,
      executionHostId: 'local',
      connectionId: null,
      target: folderTarget,
      name: repo.displayName,
      pathLabel: repo.relativePath,
      hostLabel: null,
      parentKey: null,
      discoveryIndex: 0,
      supportsHostedReview: false,
      nested: {
        relativePath: repo.relativePath,
        displayName: repo.displayName,
        depth: repo.depth,
        branch: repo.branch
      },
      initialBranch: repo.branch
    }))
}))

import { useScmRepositories } from './use-scm-repositories'

beforeEach(() => {
  mocks.publishRepos.mockClear()
  mocks.scanArgs = null
})

afterEach(cleanup)

describe('folder root repository capability', () => {
  it('does not request the folder-root repository from an old host and filters cached root rows', async () => {
    const { result } = renderHook(() => useScmRepositories())
    await waitFor(() => expect(mocks.publishRepos).toHaveBeenCalled())

    expect(result.current.rootRepoSupported).toBe(false)
    expect(result.current.nestedSupport).toBe('ready')
    expect(mocks.scanArgs).toMatchObject({
      enabled: true,
      includeRootRepo: false,
      rootKey: 'local\0/folder\0noroot',
      folderWorktree: 'folder-wt',
      folderPath: '/folder',
      target: folderTarget
    })
    expect(result.current.repos.map((repo) => repo.name)).toEqual(['app'])
    expect(result.current.repos.some((repo) => repo.nested?.relativePath === '.')).toBe(false)
    expect(mocks.publishRepos).toHaveBeenLastCalledWith(
      { key: 'scope:old-host', persistKey: 'persist:old-host' },
      result.current.repos
    )
  })
})
