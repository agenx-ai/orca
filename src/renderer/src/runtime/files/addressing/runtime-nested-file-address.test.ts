import { describe, expect, it } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import {
  recordRuntimeNestedFileSelectorSupport,
  runtimeWorkspaceFileAddress
} from './runtime-nested-file-address'

const nested = createFolderNestedGitSelector('folder-1', 'libs/core')
const target = { kind: 'environment', environmentId: 'env-old' } as const

describe('runtimeWorkspaceFileAddress', () => {
  it('reads a root repo tab through its owning folder without a dot path', () => {
    const selector = createFolderNestedGitSelector('folder-1', '.')
    expect(runtimeWorkspaceFileAddress(target, selector, 'src/a.ts')).toEqual({
      worktreeSelector: 'id:folder-1',
      relativePath: 'src/a.ts'
    })
  })

  it('reads a nested tab through its folder root on a host without nested selectors', () => {
    expect(runtimeWorkspaceFileAddress(target, nested, 'src/a.ts').worktreeSelector).toBe(
      `id:${nested}`
    )
    recordRuntimeNestedFileSelectorSupport('env-old', false)
    expect(runtimeWorkspaceFileAddress(target, nested, 'src/a.ts')).toEqual({
      worktreeSelector: 'id:folder-1',
      relativePath: 'libs/core/src/a.ts'
    })
    recordRuntimeNestedFileSelectorSupport('env-old', true)
    expect(runtimeWorkspaceFileAddress(target, nested, 'src/a.ts').relativePath).toBe('src/a.ts')
  })
})
