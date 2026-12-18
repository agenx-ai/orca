// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitBlameResult } from '../../../../../shared/git/blame/git-blame-types'
import type { GitDiffResult } from '../../../../../shared/git/diff/git-diff-compare-types'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { useAppStore } from '@/store/index'
import { isQuickDiffSymlink, loadQuickDiffBaseline } from './quick-diff-baseline'

const blame = vi.hoisted(() => {
  const state: { result: GitBlameResult } = { result: { kind: 'unavailable' } }
  return state
})
const diff = vi.hoisted(() => {
  const state: { result: GitDiffResult } = {
    result: {
      kind: 'text',
      originalContent: 'old\n',
      modifiedContent: 'new\n',
      originalIsBinary: false,
      modifiedIsBinary: false
    }
  }
  return state
})

vi.mock('@/runtime/source-control/git/runtime-git-diff-client', () => ({
  getRuntimeGitDiff: async () => diff.result
}))
vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitIgnoredPaths: async () => []
}))
vi.mock('@/runtime/source-control/git/runtime-git-blame-client', () => ({
  getRuntimeGitBlame: async () => blame.result
}))

const target = {
  git: {
    target: { kind: 'local' as const },
    worktreeId: 'repo-1::/repo',
    worktreePath: '/repo'
  },
  relativePath: 'src/a.ts'
}
const statusEntries = (): GitStatusEntry[] => [
  { path: 'src/a.ts', status: 'modified', area: 'unstaged' }
]

describe('quick diff baseline placeholders and symlinks', () => {
  const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')

  beforeEach(() => {
    diff.result = {
      kind: 'text',
      originalContent: 'old\n',
      modifiedContent: 'new\n',
      originalIsBinary: false,
      modifiedIsBinary: false
    }
    blame.result = { kind: 'unavailable' }
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  afterEach(() => {
    useAppStore.setState(useAppStore.getInitialState(), true)
    if (originalApiDescriptor) {
      Object.defineProperty(window, 'api', originalApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
    vi.clearAllMocks()
  })

  it('takes no baseline when the diff is a large-diff placeholder', async () => {
    diff.result = {
      kind: 'text',
      originalContent: '',
      modifiedContent: '',
      originalIsBinary: false,
      modifiedIsBinary: false,
      largeDiffRenderLimit: {
        limited: true,
        reason: 'character-count',
        lineCounts: null,
        characterCount: 7_000_000,
        limits: { maxLinesPerSide: 120_000, maxCombinedCharacters: 6_000_000 }
      }
    }

    await expect(loadQuickDiffBaseline(target, statusEntries)).resolves.toBeNull()
  })

  it('recognizes a symlinked file from its parent listing without following links', async () => {
    const entries = { readDir: vi.fn() }
    Object.defineProperty(window, 'api', {
      value: {
        git: { authorAvatarDataUri: () => Promise.resolve(null) },
        fs: { readDir: entries.readDir }
      },
      configurable: true,
      writable: true
    })
    const file: OpenFile = {
      id: '/repo/src/link.ts',
      filePath: '/repo/src/link.ts',
      relativePath: 'src/link.ts',
      worktreeId: 'repo-1::/repo',
      language: 'typescript',
      mode: 'edit',
      isDirty: false
    }
    useAppStore.setState({
      repos: [
        {
          id: 'repo-1',
          path: '/repo',
          displayName: 'repo',
          badgeColor: '',
          addedAt: 0,
          executionHostId: 'local'
        }
      ],
      worktreesByRepo: {
        'repo-1': [
          makeWorktree({
            id: 'repo-1::/repo',
            repoId: 'repo-1',
            path: '/repo',
            hostId: 'local'
          })
        ]
      },
      activeWorktreeId: 'repo-1::/repo',
      activeWorkspaceExecutionHostId: 'local',
      openFiles: [file]
    })
    entries.readDir.mockResolvedValue([{ name: 'link.ts', isDirectory: false, isSymlink: true }])

    await expect(isQuickDiffSymlink(useAppStore.getState(), file.id)).resolves.toBe(true)
    expect(entries.readDir).toHaveBeenCalledWith(
      expect.objectContaining({ dirPath: '/repo/src', followSymlinks: false })
    )

    entries.readDir.mockResolvedValue([{ name: 'link.ts', isDirectory: false, isSymlink: false }])
    await expect(isQuickDiffSymlink(useAppStore.getState(), file.id)).resolves.toBe(false)
  })
})
