import { describe, expect, it, vi } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callRuntimeFileMutation } from './runtime-file-mutation-rpc'
import { renameRuntimePath } from './runtime-file-mutation-client'

vi.mock('./runtime-file-mutation-rpc', () => ({ callRuntimeFileMutation: vi.fn() }))

describe('renameRuntimePath', () => {
  it('renames a nested repo file on a paired host within its folder workspace', async () => {
    const target: RuntimeClientTarget = { kind: 'environment', environmentId: 'env-1' }
    await renameRuntimePath(
      {
        target,
        worktreeId: createFolderNestedGitSelector('folder:f1', 'libs/core'),
        worktreePath: '/work/platform/libs/core'
      },
      '/work/platform/libs/core/src/a.ts',
      '/work/platform/libs/core/src/b.ts'
    )
    expect(callRuntimeFileMutation).toHaveBeenCalledWith(
      target,
      'files.rename',
      expect.objectContaining({
        worktree: 'id:folder:f1',
        oldRelativePath: 'libs/core/src/a.ts',
        newRelativePath: 'libs/core/src/b.ts'
      }),
      15_000
    )
  })
})
