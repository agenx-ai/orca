import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openBlamePrior } from './git-blame-hover-actions'
import type { GitBlameHoverEntry } from './git-blame-hover-data'

const state = {
  openFiles: [
    {
      id: 'working',
      filePath: '/folder/sub/src/new.ts',
      relativePath: 'sub/src/new.ts',
      worktreeId: 'folder-ws'
    }
  ],
  unifiedTabsByWorktree: { 'folder-ws': [{ id: 'view-1', groupId: 'group-1' }] },
  openFileRevision: vi.fn(() => ({ fileId: 'revision', viewStateId: 'view-2' })),
  setPendingEditorReveal: vi.fn()
}
vi.mock('@/store/index', () => ({ useAppStore: { getState: () => state } }))

const COMMIT = '5918b95aa1b2c3d4e5f60718293a4b5c6d7e8f90'
const PARENT = '34dc2d12519b4440cb6ecf27096b0a97d64ebb56'
const git = {
  target: { kind: 'local' as const },
  worktreeId: 'nested',
  worktreePath: '/folder/sub'
}

function entry(previous?: { oid: string; path: string }): GitBlameHoverEntry {
  return {
    lineNumber: 30,
    data: {
      fileId: 'working',
      viewStateId: 'view-1',
      target: { git, relativePath: 'src/new.ts' },
      line: {
        kind: 'commit',
        commit: { oid: COMMIT, author: 'A', authorEmail: 'a@x', authorTime: 0, summary: 's' },
        origin: { originalLine: 12, originalPath: 'src/new.ts', previous }
      },
      workingLine: 'uncommitted',
      currentUser: undefined,
      worktreeMtime: undefined
    }
  }
}

beforeEach(() => {
  state.openFileRevision.mockClear()
  state.setPendingEditorReveal.mockClear()
})

describe('openBlamePrior', () => {
  it("opens the parent revision by its path there, beside the editor, at the line's origin", () => {
    openBlamePrior(entry({ oid: PARENT, path: 'src/old.ts' }))

    expect(state.openFileRevision).toHaveBeenCalledWith(
      'folder-ws',
      '/folder/sub/src/old.ts',
      'sub/src/old.ts',
      { oid: PARENT, path: 'src/old.ts', git },
      'typescript',
      expect.objectContaining({ placementWorkspaceId: 'folder-ws', targetGroupId: 'group-1' })
    )
    expect(state.setPendingEditorReveal).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: 'revision', viewStateId: 'view-2', line: 12 })
    )
  })

  it('opens nothing for a line with no previous revision', () => {
    openBlamePrior(entry())

    expect(state.openFileRevision).not.toHaveBeenCalled()
    expect(state.setPendingEditorReveal).not.toHaveBeenCalled()
  })
})
