import { describe, expect, it } from 'vitest'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { resolveWorkspaceDirectory, type WorkspaceDirectoryState } from './workspace-directory'

const folder: FolderWorkspace = {
  id: 'f1',
  projectGroupId: 'group-1',
  name: 'Platform workspace',
  folderPath: '/work/platform',
  connectionId: null,
  linkedTask: null,
  comment: '',
  isArchived: false,
  isUnread: false,
  isPinned: false,
  sortOrder: 1,
  lastActivityAt: 0,
  createdAt: 1,
  updatedAt: 1
}

const state: WorkspaceDirectoryState = {
  worktreesByRepo: {},
  folderWorkspaces: [folder],
  floatingWorkspacePath: null
}

describe('resolveWorkspaceDirectory', () => {
  it('places a nested repo under its folder workspace', () => {
    const nested = createFolderNestedGitSelector('folder:f1', 'libs/core')
    expect(resolveWorkspaceDirectory(state, nested)).toBe('/work/platform/libs/core')
  })

  it('places a folder root repo at the folder itself', () => {
    const root = createFolderNestedGitSelector('folder:f1', '.')
    expect(resolveWorkspaceDirectory(state, root)).toBe('/work/platform')
  })
})
