import { describe, expect, it } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { gitGraphScope } from './git-graph-tab'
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
