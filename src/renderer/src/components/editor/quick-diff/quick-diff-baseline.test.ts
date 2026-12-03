import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitBlameResult } from '../../../../../shared/git/blame/git-blame-types'
import type { GitDiffResult } from '../../../../../shared/git/diff/git-diff-compare-types'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import { loadQuickDiffBaseline } from './quick-diff-baseline'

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
