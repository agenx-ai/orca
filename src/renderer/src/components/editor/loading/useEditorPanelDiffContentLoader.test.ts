// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { resolveEditChangesDiffTarget } from './useEditorPanelDiffContentLoader'

const mocks = vi.hoisted(() => ({
  loadUnpublishedFolderBlameTarget: vi.fn(),
  resolveGitBlameTarget: vi.fn(),
  getEditorFileReadContext: vi.fn()
}))

vi.mock('../blame/git-blame-target', () => ({
  loadUnpublishedFolderBlameTarget: mocks.loadUnpublishedFolderBlameTarget,
  resolveGitBlameTarget: mocks.resolveGitBlameTarget
}))
vi.mock('@/lib/editor/file-operations/editor-file-operation-owner', () => ({
  getEditorFileReadContext: mocks.getEditorFileReadContext
}))

const folderFile: OpenFile = {
  id: 'folder:ws-1::edit::hover-repo/sample.ts',
  filePath: '/tmp/folder/hover-repo/sample.ts',
  relativePath: 'hover-repo/sample.ts',
  worktreeId: 'folder:ws-1',
  language: 'typescript',
  mode: 'edit',
  isDirty: false,
  runtimeEnvironmentId: null
}

const dummyState = useAppStore.getState()

beforeEach(() => {
  mocks.loadUnpublishedFolderBlameTarget.mockReset()
  mocks.resolveGitBlameTarget.mockReset()
  mocks.getEditorFileReadContext.mockReset()
})

describe('resolveEditChangesDiffTarget', () => {
  it('routes folder-workspace edit tabs to the nested repository instead of the folder root', async () => {
    mocks.loadUnpublishedFolderBlameTarget.mockReturnValue(
      Promise.resolve({
        git: {
          target: { kind: 'local' },
          worktreeId: 'folder-nested-git::folder:ws-1::hover-repo',
          worktreePath: '/tmp/folder/hover-repo'
        },
        relativePath: 'sample.ts'
      })
    )

    const target = await resolveEditChangesDiffTarget(dummyState, folderFile)
    expect(target).toEqual({
      gitContext: {
        target: { kind: 'local' },
        worktreeId: 'folder-nested-git::folder:ws-1::hover-repo',
        worktreePath: '/tmp/folder/hover-repo'
      },
      relativePath: 'sample.ts'
    })
    expect(mocks.getEditorFileReadContext).not.toHaveBeenCalled()
  })

  it('uses the published SCM repo target when no unpublished folder scan is needed', async () => {
    mocks.loadUnpublishedFolderBlameTarget.mockReturnValue(null)
    mocks.resolveGitBlameTarget.mockReturnValue({
      git: {
        target: { kind: 'local' },
        worktreeId: 'folder-nested-git::folder:ws-1::hover-repo',
        worktreePath: '/tmp/folder/hover-repo'
      },
      relativePath: 'sample.ts'
    })

    const target = await resolveEditChangesDiffTarget(dummyState, folderFile)
    expect(target.gitContext.worktreePath).toBe('/tmp/folder/hover-repo')
    expect(target.relativePath).toBe('sample.ts')
  })

  it('falls back to the tab root context when no repo resolver matches', async () => {
    mocks.loadUnpublishedFolderBlameTarget.mockReturnValue(null)
    mocks.resolveGitBlameTarget.mockReturnValue(null)
    mocks.getEditorFileReadContext.mockReturnValue({
      target: { kind: 'local' },
      connectionId: undefined
    })

    const target = await resolveEditChangesDiffTarget(dummyState, folderFile)
    expect(target).toEqual({
      gitContext: {
        target: { kind: 'local' },
        worktreeId: 'folder:ws-1',
        worktreePath: '/tmp/folder',
        connectionId: undefined
      },
      relativePath: 'hover-repo/sample.ts'
    })
  })
})
