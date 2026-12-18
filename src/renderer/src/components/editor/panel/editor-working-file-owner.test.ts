import { describe, expect, it } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { workingFileOwner } from './editor-working-file-owner'

describe('workingFileOwner', () => {
  it('moves a nested repo file under its folder workspace', () => {
    const worktreeId = createFolderNestedGitSelector('folder:f1', 'libs/core')
    expect(workingFileOwner({ worktreeId, relativePath: 'src/a.ts' })).toEqual({
      worktreeId: 'folder:f1',
      relativePath: 'libs/core/src/a.ts'
    })
  })

  it('keeps the relative path of a folder root repo file', () => {
    const worktreeId = createFolderNestedGitSelector('folder:f1', '.')
    expect(workingFileOwner({ worktreeId, relativePath: 'src/a.ts' })).toEqual({
      worktreeId: 'folder:f1',
      relativePath: 'src/a.ts'
    })
  })

  it('leaves a worktree file as it is', () => {
    expect(workingFileOwner({ worktreeId: 'repo-1::/work/repo', relativePath: 'a.ts' })).toEqual({
      worktreeId: 'repo-1::/work/repo',
      relativePath: 'a.ts'
    })
  })
})
