// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { fileHasGitBaseline } from './changes-mode-git-baseline'
import { useFolderGitMarkerPresent } from './folder-git-marker'
import { useNestedGitOwner } from './nested-git-owner'

vi.mock('@/lib/editor/file-operations/editor-file-operation-owner', () => ({
  getEditorFileReadContext: () => ({ target: { kind: 'local' } })
}))
vi.mock('@/store/folder-workspaces/folder-workspace-path-status-read', () => ({
  readFolderWorkspacePathStatus: async ({ path }: { path: string }) => ({
    path,
    exists: false,
    reason: 'missing'
  })
}))
const nestedTarget = vi.hoisted(() => vi.fn())
vi.mock('../blame/git-blame-target', () => ({
  loadUnpublishedFolderBlameTarget: nestedTarget,
  resolveGitBlameTarget: () => null
}))

const worktreeId = folderWorkspaceKey('group')

afterEach(cleanup)

describe('Changes baseline in a folder without its own .git', () => {
  it.each([
    ['a nested repository file', 'nested:repo', true],
    ['a plain file', null, false]
  ])('answers for %s', async (name, repoId, expected) => {
    nestedTarget.mockResolvedValue(
      repoId && {
        git: { target: { kind: 'local' }, worktreeId: repoId, worktreePath: '/group/repo' },
        relativePath: 'a.ts'
      }
    )
    const file = makeOpenFile({
      id: name,
      filePath: '/group/repo/a.ts',
      relativePath: 'repo/a.ts',
      worktreeId
    })
    const { result } = renderHook(() => {
      const marker = useFolderGitMarkerPresent(file, true)
      return useNestedGitOwner(file, marker === false)
    })
    await act(async () => {})

    expect(result.current).toBe(expected)
    expect(fileHasGitBaseline(useAppStore.getState(), file)).toBe(expected)
  })
})
