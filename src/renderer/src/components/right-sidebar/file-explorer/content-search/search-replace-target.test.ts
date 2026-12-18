// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { createFileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import { createFolderNestedGitSelector } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { searchFileEditTabs } from './search-replace-target'

vi.mock('../../../../../../shared/workspace-layout/layout-owner-switch', () => ({
  ORCA_LAYOUT_OWNER_IS_MAIN: true
}))

const FOLDER = 'folder:f1'
const WORKTREE = 'r1::/work'
const FILE = { filePath: '/work/ccc/git2/rep1.txt', relativePath: 'ccc/git2/rep1.txt' }

function setFolder(executionHostId: ExecutionHostId) {
  useAppStore.setState({
    folderWorkspaces: [folder('f1', 'g1', { folderPath: '/work', executionHostId })],
    projectGroups: [group('g1', 'group', { executionHostId })],
    activeWorktreeId: FOLDER,
    activeWorkspaceExecutionHostId: executionHostId
  })
}

function setWorktree(hostId: ExecutionHostId, runtimeOwnerEnvironmentId?: string) {
  useAppStore.setState({
    worktreesByRepo: {
      r1: [
        makeWorktree({
          id: WORKTREE,
          repoId: 'r1',
          path: '/work',
          hostId,
          runtimeOwnerEnvironmentId
        })
      ]
    },
    activeWorktreeId: WORKTREE,
    activeWorkspaceExecutionHostId: hostId
  })
}

function openEditTab(worktreeId: string, runtimeEnvironmentId: string | null): string {
  const opened = useAppStore
    .getState()
    .openFile(
      { ...FILE, worktreeId, runtimeEnvironmentId, language: 'plaintext', mode: 'edit' },
      { suppressActiveRuntimeFallback: runtimeEnvironmentId === null }
    )
  if (typeof opened !== 'string') {
    throw new Error('Expected synchronous openFile id')
  }
  return opened
}

function tabsForSearchResult(
  worktreeId: string,
  executionHostId: ExecutionHostId,
  runtimeEnvironmentId: string | null
) {
  const owner = createFileSearchResultOwner(worktreeId, runtimeEnvironmentId, {
    rootPath: '/work',
    executionHostId
  })
  return searchFileEditTabs(useAppStore.getState(), { owner, ...FILE }).map((tab) => tab.id)
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    repos: [],
    worktreesByRepo: {},
    detectedWorktreesByRepo: {},
    folderWorkspaces: [],
    projectGroups: [],
    runtimeEnvironments: [],
    runtimeEnvironmentCatalogHydrated: true,
    removedRuntimeEnvironmentIds: new Set()
  })
})

describe('searchFileEditTabs finds the open tabs of a search result', () => {
  it('in a folder on a paired server, including tabs opened through a nested repo', () => {
    setFolder('runtime:env-1')
    const root = openEditTab(FOLDER, 'env-1')
    const nested = openEditTab(createFolderNestedGitSelector(FOLDER, 'ccc/git2'), 'env-1')

    expect(tabsForSearchResult(FOLDER, 'runtime:env-1', 'env-1')).toEqual([root, nested])
  })

  it('in a local folder', () => {
    setFolder('local')
    const root = openEditTab(FOLDER, null)

    expect(tabsForSearchResult(FOLDER, 'local', null)).toEqual([root])
  })

  it('in a worktree on a paired server and a local worktree', () => {
    setWorktree('runtime:env-1', 'env-1')
    const remote = openEditTab(WORKTREE, 'env-1')
    expect(tabsForSearchResult(WORKTREE, 'runtime:env-1', 'env-1')).toEqual([remote])

    useAppStore.setState({ openFiles: [] })
    setWorktree('local')
    const local = openEditTab(WORKTREE, null)
    expect(tabsForSearchResult(WORKTREE, 'local', null)).toEqual([local])
  })
})
