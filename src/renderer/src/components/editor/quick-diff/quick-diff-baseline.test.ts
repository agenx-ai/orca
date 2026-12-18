import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitBlameResult } from '../../../../../shared/git/blame/git-blame-types'
import type { GitDiffResult } from '../../../../../shared/git/diff/git-diff-compare-types'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import type { AppState } from '@/store/types'
import { isQuickDiffTargetObserved, loadQuickDiffBaseline } from './quick-diff-baseline'

const blame = vi.hoisted(() => {
  const state: { result: GitBlameResult } = { result: { kind: 'unavailable' } }
  return state
})
const diff = vi.hoisted(() => {
  const state: { result: GitDiffResult } = {
    result: {
      kind: 'text',
      originalContent: '',
      modifiedContent: 'one\ntwo\n',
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
  git: { target: { kind: 'local' as const }, worktreeId: 'nested', worktreePath: '/work/git1' },
  relativePath: 'rep5.txt'
}
// Status read before the file was created, as an unselected folder repo keeps it.
const staleStatus = (): GitStatusEntry[] => []

describe('quick diff baseline with an empty index side', () => {
  beforeEach(() => {
    blame.result = { kind: 'unavailable' }
    diff.result = {
      kind: 'text',
      originalContent: '',
      modifiedContent: 'one\ntwo\n',
      originalIsBinary: false,
      modifiedIsBinary: false
    }
  })

  it('has none for a file its repo does not index, whatever stale status says', async () => {
    blame.result = { kind: 'untracked', workingTreeState: 'working' }
    expect(await loadQuickDiffBaseline(target, staleStatus)).toBeNull()
  })

  it('compares a staged new empty file and a tracked empty file against the empty blob', async () => {
    blame.result = { kind: 'untracked', workingTreeState: 'working', indexText: '' }
    expect(await loadQuickDiffBaseline(target, staleStatus)).toEqual({ text: '', canRevert: true })
    blame.result = {
      kind: 'ready',
      workingTreeState: 'working',
      headOid: 'h',
      commits: [],
      ranges: [],
      headText: ''
    }
    expect(await loadQuickDiffBaseline(target, staleStatus)).toEqual({ text: '', canRevert: true })
  })

  it('returns null immediately when getDiff reports originalMissing', async () => {
    blame.result = { kind: 'untracked', workingTreeState: 'working', indexText: '' }
    diff.result = {
      kind: 'text',
      originalContent: '',
      modifiedContent: 'one\ntwo\n',
      originalIsBinary: false,
      modifiedIsBinary: false,
      originalMissing: true
    }
    expect(await loadQuickDiffBaseline(target, staleStatus)).toBeNull()
  })

  it('keeps the raw blob for display while disabling revert when checkout conversion failed', async () => {
    diff.result = {
      kind: 'text',
      originalContent: 'version https://git-lfs.github.com/spec/v1\n',
      modifiedContent: 'working text\n',
      originalIsBinary: false,
      modifiedIsBinary: false,
      originalConversionFailed: true
    }
    expect(await loadQuickDiffBaseline(target, staleStatus)).toEqual({
      text: 'version https://git-lfs.github.com/spec/v1\n',
      canRevert: false
    })
  })
})

describe('isQuickDiffTargetObserved', () => {
  function makeAppState(overrides: Partial<AppState> = {}): AppState {
    const state = {
      activeWorktreeId: 'wt-1',
      activeWorkspaceExecutionHostId: null,
      rightSidebarOpen: false,
      rightSidebarTab: 'explorer',
      rightSidebarExplorerView: 'files',
      openFiles: [],
      repos: [{ id: 'repo-1', path: '/work/repo', kind: 'git' }],
      worktreesByRepo: {
        'repo-1': [{ id: 'wt-1', repoId: 'repo-1', path: '/work/repo' }]
      },
      gitStatusByWorktree: { 'wt-1': [] },
      gitStatusHugeByWorktree: {},
      ...overrides
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double carries only the AppState fields these selectors read.
    return state as unknown as AppState
  }

  const hugeStatus = { 'wt-1': { limit: 50000 } }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double carries only the repo fields these selectors read.
  const folderRepos = [
    { id: 'repo-1', path: '/work/folder', kind: 'folder' }
  ] as unknown as AppState['repos']

  it('treats the actively polled single-repo worktree as observed even when SCM is closed', () => {
    const singleRepoTarget = {
      git: { target: { kind: 'local' as const }, worktreeId: 'wt-1', worktreePath: '/work/repo' },
      relativePath: 'a.ts'
    }
    expect(isQuickDiffTargetObserved(makeAppState(), singleRepoTarget)).toBe(true)
    // Truncated huge status pauses active polling and cannot prove absence.
    expect(
      isQuickDiffTargetObserved(
        makeAppState({
          gitStatusHugeByWorktree: hugeStatus
        }),
        singleRepoTarget
      )
    ).toBe(false)
  })

  it('keeps folder workspaces unobserved while SCM is closed', () => {
    const folderTarget = {
      git: { target: { kind: 'local' as const }, worktreeId: 'wt-1', worktreePath: '/work/folder' },
      relativePath: 'sub/a.ts'
    }
    expect(
      isQuickDiffTargetObserved(
        makeAppState({
          repos: folderRepos
        }),
        folderTarget
      )
    ).toBe(false)
  })
})
