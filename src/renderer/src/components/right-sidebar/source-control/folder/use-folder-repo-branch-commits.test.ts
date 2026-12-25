// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  GitHistoryItem,
  GitHistoryItemRef,
  GitHistoryResult
} from '../../../../../../shared/git/history/git-history-types'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'

const getHistory = vi.hoisted(() => vi.fn())
const toastError = vi.hoisted(() => vi.fn())

vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitHistory: getHistory
}))
vi.mock('sonner', () => ({ toast: { error: toastError } }))

import { useFolderRepoBranchCommits } from './use-folder-repo-branch-commits'
import { FOLDER_BRANCH_COMMIT_LIMIT } from './folder-repo-branch-data'

const context: RuntimeGitContext = {
  target: { kind: 'local' },
  worktreeId: 'folder:branch-commits',
  worktreePath: '/repo'
}
const branch: GitHistoryItemRef = {
  id: 'refs/heads/main',
  name: 'main',
  category: 'branches'
}

function item(id: string): GitHistoryItem {
  return { id, parentIds: [], subject: id, message: id }
}

function page(
  items: GitHistoryItem[],
  overrides: Partial<GitHistoryResult> = {}
): GitHistoryResult {
  return {
    items,
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: FOLDER_BRANCH_COMMIT_LIMIT,
    ...overrides
  }
}

const flush = () => Promise.resolve()

beforeEach(() => {
  getHistory.mockReset()
  toastError.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('useFolderRepoBranchCommits', () => {
  it('refetches the first page without merging old items when a later page reports a changed history token', async () => {
    getHistory
      .mockResolvedValueOnce(page([item('first')], { hasMore: true, historyToken: 'stale-token' }))
      .mockResolvedValueOnce(page([], { historyChanged: true }))
      .mockResolvedValueOnce(page([item('fresh')]))
    const cacheKey = { repoKey: 'repo-a', worktreeId: 'wt-a', view: 'branches' }
    const { result } = renderHook(() => useFolderRepoBranchCommits({ cacheKey, context }))

    await act(async () => {
      result.current.loadCommits(branch)
      await flush()
    })
    expect(result.current.commits[branch.id]).toMatchObject({
      status: 'ready',
      result: { items: [{ id: 'first' }] }
    })

    await act(async () => {
      result.current.loadMore(branch)
      await flush()
      await flush()
    })

    expect(getHistory).toHaveBeenCalledTimes(3)
    expect(getHistory.mock.calls[0][1]).toEqual({
      refs: [branch.id],
      limit: FOLDER_BRANCH_COMMIT_LIMIT
    })
    expect(getHistory.mock.calls[1][1]).toEqual({
      refs: [branch.id],
      limit: FOLDER_BRANCH_COMMIT_LIMIT,
      skip: 1,
      historyToken: 'stale-token'
    })
    expect(getHistory.mock.calls[2][1]).toEqual({
      refs: [branch.id],
      limit: FOLDER_BRANCH_COMMIT_LIMIT
    })
    expect(result.current.commits[branch.id]).toMatchObject({
      status: 'ready',
      result: { items: [{ id: 'fresh' }] }
    })
  })

  it('ignores a stale page error after a new generation starts', async () => {
    const oldRequest = Promise.withResolvers<GitHistoryResult>()
    const newRequest = Promise.withResolvers<GitHistoryResult>()
    getHistory.mockReturnValueOnce(oldRequest.promise).mockReturnValueOnce(newRequest.promise)
    const cacheKey = { repoKey: 'repo-b', worktreeId: 'wt-b', view: 'branches' }
    const { result } = renderHook(() => useFolderRepoBranchCommits({ cacheKey, context }))

    act(() => result.current.loadCommits(branch))
    expect(result.current.commits[branch.id]).toEqual({ status: 'loading' })
    act(() => result.current.clearCommits())
    expect(result.current.commits).toEqual({})

    act(() => result.current.loadCommits(branch))
    expect(result.current.commits[branch.id]).toEqual({ status: 'loading' })

    await act(async () => {
      oldRequest.reject(new Error('stale failure'))
      await flush()
    })
    expect(result.current.commits[branch.id]).toEqual({ status: 'loading' })
    expect(toastError).not.toHaveBeenCalled()

    await act(async () => {
      newRequest.resolve(page([item('current')]))
      await flush()
    })
    expect(result.current.commits[branch.id]).toMatchObject({
      status: 'ready',
      result: { items: [{ id: 'current' }] }
    })
  })

  it('ignores an old page response after a new generation starts', async () => {
    const oldRequest = Promise.withResolvers<GitHistoryResult>()
    const newRequest = Promise.withResolvers<GitHistoryResult>()
    getHistory.mockReturnValueOnce(oldRequest.promise).mockReturnValueOnce(newRequest.promise)
    const cacheKey = { repoKey: 'repo-c', worktreeId: 'wt-c', view: 'branches' }
    const { result } = renderHook(() => useFolderRepoBranchCommits({ cacheKey, context }))

    act(() => result.current.loadCommits(branch))
    act(() => result.current.clearCommits())
    act(() => result.current.loadCommits(branch))

    await act(async () => {
      oldRequest.resolve(page([item('stale')]))
      await flush()
    })
    expect(result.current.commits[branch.id]).toEqual({ status: 'loading' })

    await act(async () => {
      newRequest.resolve(page([item('latest')]))
      await flush()
    })
    expect(result.current.commits[branch.id]).toMatchObject({
      status: 'ready',
      result: { items: [{ id: 'latest' }] }
    })
  })
})
