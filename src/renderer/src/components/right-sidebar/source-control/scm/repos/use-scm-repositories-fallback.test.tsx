// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Repo } from '../../../../../../../shared/repository/repo-types'
import type { FolderNestedRepoScanResult } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import { selectScmScopeKey } from '@/lib/source-control/scm-view/scm-view-store'

const FOLDER_REPO: Repo = {
  id: 'folder-project-repo',
  path: '/work/folder',
  displayName: 'folder',
  badgeColor: '#000',
  addedAt: 1,
  kind: 'folder',
  executionHostId: 'local'
}
const FOLDER_WORKTREE = makeWorktree({
  id: 'wt-folder-project',
  repoId: FOLDER_REPO.id,
  path: '/work/folder',
  hostId: 'local'
})
const SCAN: FolderNestedRepoScanResult = {
  folderPath: '/work/folder',
  repos: [{ relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' }],
  durationMs: 1,
  maxDepth: 5,
  maxRepos: 100,
  settingsFingerprint: 'fp',
  settingsError: false,
  autorefresh: true,
  autofetch: false,
  autofetchPeriod: 180,
  stopped: false,
  timedOut: false,
  truncated: false
}

vi.mock('@/components/right-sidebar/source-control/folder/use-folder-repos', () => ({
  useFolderReposScan: () => ({
    result: SCAN,
    settingsVerified: true,
    scanning: false,
    loading: false,
    error: null,
    scanProgress: null,
    stopped: false,
    rescan: () => {},
    cancelScan: () => {}
  })
}))
vi.mock('@/components/right-sidebar/source-control/folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))
vi.mock('./use-scm-repo-reachable', () => ({
  useScmHostReachable: () => true,
  useScmRepoReachable: () => true
}))
vi.mock('@/lib/source-control/review/review-owner', () => ({
  resolveReviewRepository: (repos: readonly Repo[], worktree?: { repoId: string }) =>
    repos.find((repo) => repo.id === worktree?.repoId) ?? null
}))

import { useScmRepositories } from './use-scm-repositories'

const ORIGINAL = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState({
    repos: [FOLDER_REPO],
    worktreesByRepo: { [FOLDER_REPO.id]: [FOLDER_WORKTREE] },
    activeRepoId: FOLDER_REPO.id,
    activeWorktreeId: FOLDER_WORKTREE.id,
    activeWorkspaceExecutionHostId: 'local',
    activeWorkspaceKey: 'folder:missing-workspace',
    folderWorkspaces: [],
    gitStatusBranchByWorktree: {},
    runtimeEnvironments: []
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(ORIGINAL, true)
})

describe('folder project without an active folder workspace', () => {
  it('reads the project workspace and its scanned repositories instead of an empty panel', () => {
    const { result } = renderHook(() => useScmRepositories())
    const scopeKey = selectScmScopeKey(useAppStore.getState())

    expect(scopeKey).not.toBeNull()
    expect(result.current.scopeKey).toBe(scopeKey)
    expect(result.current.folder?.folderPath).toBe('/work/folder')
    expect(result.current.folder?.folderWorktree.id).toBe(FOLDER_WORKTREE.id)
    expect(result.current.repos.map((repo) => repo.name)).toEqual(['app'])
    expect(result.current.repos[0]?.worktreePath).toBe('/work/folder/app')
  })
})
