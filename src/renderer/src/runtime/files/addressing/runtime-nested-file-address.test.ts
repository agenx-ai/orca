import { describe, expect, it } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { runtimeWorkspaceFileAddress } from './runtime-nested-file-address'

const target = { kind: 'environment', environmentId: 'env-1' } as const

describe('runtimeWorkspaceFileAddress', () => {
  it('addresses a root repo tab through its owning folder without a dot path', () => {
    const selector = createFolderNestedGitSelector('folder-1', '.')
    expect(runtimeWorkspaceFileAddress(target, selector, 'src/a.ts')).toEqual({
      worktreeSelector: 'id:folder-1',
      relativePath: 'src/a.ts'
    })
  })

  it('addresses a nested repo tab through its folder root', () => {
    const selector = createFolderNestedGitSelector('folder-1', 'libs/core')
    expect(runtimeWorkspaceFileAddress(target, selector, 'src/a.ts')).toEqual({
      worktreeSelector: 'id:folder-1',
      relativePath: 'libs/core/src/a.ts'
    })
  })
})
