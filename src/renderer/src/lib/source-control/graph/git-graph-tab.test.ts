import { describe, expect, it } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import {
  findOpenGitGraphTabId,
  gitGraphScope,
  gitGraphTabHost,
  gitGraphTabId,
  gitGraphTabIdHost
} from './git-graph-tab'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { buildLayoutFrameSlices } from '@/store/workspace-layout/frames/workspace-layout-frame-slices'
import { local, repo } from '@/components/editor/git-graph/git-graph-workspace.test-fixtures'

const FOLDER_ID = 'folder-repo::/root/work'

describe('gitGraphScope', () => {
  it('scopes a repo nested in an "Open as Folder" project on a runtime host', () => {
    const folderRepo = {
      ...repo,
      id: 'folder-repo',
      path: '/root/work',
      kind: 'folder' as const,
      executionHostId: 'runtime:env-1' as const
    }
    const folderWorktree = {
      ...local,
      id: FOLDER_ID,
      repoId: 'folder-repo',
      path: '/root/work',
      hostId: 'runtime:env-1' as const
    }
    const selector = createFolderNestedGitSelector(FOLDER_ID, 'services/api')

    const scope = gitGraphScope(selector, {
      repos: [folderRepo],
      worktreesByRepo: { 'folder-repo': [folderWorktree] },
      activeWorktreeId: FOLDER_ID,
      activeWorkspaceExecutionHostId: 'runtime:env-1'
    })

    expect(scope?.worktree.path).toBe('/root/work/services/api')
    expect(scope?.route).toEqual({
      executionHostId: 'runtime:env-1',
      runtimeEnvironmentId: 'env-1'
    })
    expect(scope?.target).toEqual({ kind: 'environment', environmentId: 'env-1' })
  })
})

function graphFile(id: string, executionHostId: ExecutionHostId | null = null) {
  return {
    id,
    ...(executionHostId
      ? {
          operationProvenance: {
            generation: {
              route: { executionHostId, runtimeEnvironmentId: null },
              runtimeConnectionGeneration: null,
              runtimePairingRevision: undefined,
              runtimeSshGeneration: null,
              nestedSshGeneration: null,
              directSshGeneration: null
            },
            ownershipProjection: 'explicit' as const
          }
        }
      : {})
  }
}

describe('git graph tab ids', () => {
  it('gives the same worktree id on two hosts two tab ids that name their hosts', () => {
    expect(gitGraphTabId('r::/repo', 'local')).toBe('r::/repo::git-graph::local')
    expect(gitGraphTabId('r::/repo', 'ssh:box')).toBe('r::/repo::git-graph::ssh:box')
    expect(gitGraphTabIdHost('r::/repo::git-graph::ssh:box')).toBe('ssh:box')
    expect(gitGraphTabIdHost('r::/repo::git-graph')).toBeNull()
  })

  it('focuses only the tab of the requested host', () => {
    const state = {
      repos: [],
      worktreesByRepo: {},
      openFiles: [graphFile('r::/repo::git-graph::ssh:box', 'ssh:box')]
    }

    expect(findOpenGitGraphTabId(state, 'r::/repo', 'ssh:box')).toBe('r::/repo::git-graph::ssh:box')
    expect(findOpenGitGraphTabId(state, 'r::/repo', 'local')).toBeNull()
  })

  it('reuses an unqualified tab saved before ids carried hosts on the host it opened on', () => {
    const state = {
      repos: [],
      worktreesByRepo: {},
      openFiles: [graphFile('r::/repo::git-graph', 'runtime:env-1')]
    }

    expect(findOpenGitGraphTabId(state, 'r::/repo', 'runtime:env-1')).toBe('r::/repo::git-graph')
    expect(findOpenGitGraphTabId(state, 'r::/repo', 'local')).toBeNull()
  })

  it('routes a restored unqualified tab without provenance by its worktree host', () => {
    const state = {
      repos: [repo],
      worktreesByRepo: { r: [local] },
      activeWorktreeId: local.id,
      activeWorkspaceExecutionHostId: 'local' as const,
      openFiles: [graphFile('r::/repo::git-graph')]
    }

    expect(gitGraphTabHost({ tabId: 'r::/repo::git-graph', worktreeId: local.id }, state)).toBe(
      'local'
    )
    expect(findOpenGitGraphTabId(state, local.id, 'local')).toBe('r::/repo::git-graph')
  })
})

describe('restored unqualified git graph tabs', () => {
  const LEGACY_ID = 'r::/repo::git-graph'
  // The same worktree id on this machine and on an SSH host; the saved graph tab belongs to the SSH copy.
  function restoredState() {
    const slices = buildLayoutFrameSlices({
      layouts: {
        [local.id]: {
          worktreeId: local.id,
          groups: [{ id: 'g1', tabIds: [LEGACY_ID] }],
          tabs: [
            {
              id: LEGACY_ID,
              kind: 'git-graph',
              entityId: LEGACY_ID,
              executionHostId: 'ssh:box',
              createdAt: 1,
              customTitle: null,
              color: null,
              editorView: {
                view: { mode: 'git-graph' },
                file: {
                  worktreeId: local.id,
                  filePath: LEGACY_ID,
                  relativePath: 'Git Graph',
                  language: 'plaintext'
                }
              }
            }
          ],
          editorFiles: [],
          browserTabs: []
        }
      },
      facts: { tabLabels: {}, terminalRows: {}, scrollback: {}, browserTabs: {} },
      view: {
        activeRepoId: null,
        activeWorktreeId: null,
        activeTabId: null,
        groups: {},
        lastFocusedAt: {},
        panes: {},
        editorDrafts: {}
      }
    })
    return {
      repos: [repo, { ...repo, executionHostId: 'ssh:box' as const }],
      worktreesByRepo: { r: [local, { ...local, hostId: 'ssh:box' as const }] },
      // The local copy is selected while the SSH copy's tab is restored.
      activeWorktreeId: local.id,
      activeWorkspaceExecutionHostId: 'local' as const,
      openFiles: slices.openFiles,
      unifiedTabsByWorktree: slices.unifiedTabsByWorktree
    }
  }

  it('keeps the host the layout saved instead of the active selection', () => {
    const state = restoredState()

    expect(state.openFiles.map((file) => file.id)).toEqual([LEGACY_ID])
    expect(gitGraphTabHost({ tabId: LEGACY_ID, worktreeId: local.id }, state)).toBe('ssh:box')
    expect(findOpenGitGraphTabId(state, local.id, 'local')).toBeNull()
    expect(findOpenGitGraphTabId(state, local.id, 'ssh:box')).toBe(LEGACY_ID)
  })

  it('claims no host for a tab whose host is unknown when the id is listed on several', () => {
    const state = { ...restoredState(), unifiedTabsByWorktree: {} }

    expect(gitGraphTabHost({ tabId: LEGACY_ID, worktreeId: local.id }, state)).toBeUndefined()
    expect(findOpenGitGraphTabId(state, local.id, 'local')).toBeNull()
  })
})
