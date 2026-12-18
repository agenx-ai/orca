// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import {
  readFolderRepoRefsRevision,
  subscribeFolderRepoRefs
} from '../folder/folder-repo-refs-invalidation'
import type { BranchPickerOptions } from './use-branch-picker'
import type { RuntimeGitLocalBranches } from '../../../../../../shared/worktree/catalog/runtime-worktree-contracts'

const client = vi.hoisted(() => ({
  listRuntimeGitBranches: vi.fn<() => Promise<RuntimeGitLocalBranches>>(),
  searchRuntimeRemoteBranches: vi.fn<() => Promise<unknown>>(),
  switchRuntimeGitBranch: vi.fn<() => Promise<{ ok: true; branch: string }>>(),
  toastError: vi.fn()
}))
vi.mock('@/runtime/source-control/git/runtime-git-branch-client', () => ({
  listRuntimeGitBranches: client.listRuntimeGitBranches,
  searchRuntimeRemoteBranches: client.searchRuntimeRemoteBranches,
  switchRuntimeGitBranch: client.switchRuntimeGitBranch,
  branchSwitchExistingBranch: () => null
}))
vi.mock('sonner', () => ({ toast: { error: client.toastError } }))

const { useBranchPicker } = await import('./use-branch-picker')

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  client.listRuntimeGitBranches.mockReset()
  client.searchRuntimeRemoteBranches.mockReset()
  client.switchRuntimeGitBranch.mockReset()
  client.toastError.mockReset()
})

// Shared references keep the route stable, so only the branch prop changes between renders.
const options: BranchPickerOptions = {
  branch: 'main',
  context: { target: { kind: 'local' }, worktreeId: 'wt', worktreePath: '/repo' },
  repoId: 'repo',
  hostId: 'local',
  hostLabel: 'This computer',
  workspaceLabel: 'repo',
  workspaces: new Map(),
  onOpenWorkspace: () => {},
  onSwitched: () => {}
}

it('re-reads local branches and keeps the query when a terminal checkout changes the branch', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  client.searchRuntimeRemoteBranches.mockResolvedValue({ refs: [], truncated: false })
  client.listRuntimeGitBranches.mockResolvedValueOnce({
    current: 'main',
    branches: ['main', 'manual']
  })
  const picker = renderHook(({ branch }) => useBranchPicker({ ...options, branch }), {
    initialProps: { branch: 'main' }
  })
  act(() => picker.result.current.setOpen(true))
  act(() => picker.result.current.setQuery('ma'))
  await act(() => vi.advanceTimersByTimeAsync(500))
  expect(picker.result.current.rows.find((row) => row.current)?.label).toBe('main')

  client.listRuntimeGitBranches.mockResolvedValueOnce({
    current: 'manual',
    branches: ['main', 'manual']
  })
  picker.rerender({ branch: 'manual' })
  await act(() => vi.advanceTimersByTimeAsync(500))

  expect(client.listRuntimeGitBranches).toHaveBeenCalledTimes(2)
  expect(picker.result.current.query).toBe('ma')
  const localRows = picker.result.current.rows.filter((row) => row.target.kind === 'local')
  expect(localRows.map((row) => [row.label, Boolean(row.current)])).toEqual([
    ['manual', true],
    ['main', false]
  ])
})

it('invalidates only the switched nested repo once and notifies on failure', async () => {
  const targetId = createFolderNestedGitSelector('folder:branch-switch', 'target')
  const otherId = createFolderNestedGitSelector('folder:branch-switch', 'other')
  client.searchRuntimeRemoteBranches.mockResolvedValue({ refs: [], truncated: false })
  client.listRuntimeGitBranches.mockResolvedValue({
    current: 'main',
    branches: ['main', 'topic']
  })
  client.switchRuntimeGitBranch.mockResolvedValueOnce({ ok: true, branch: 'topic' })
  const pickerOptions: BranchPickerOptions = {
    ...options,
    context: { target: { kind: 'local' }, worktreeId: targetId, worktreePath: '/repo/target' }
  }
  const picker = renderHook(() => useBranchPicker(pickerOptions))
  act(() => picker.result.current.setOpen(true))
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  const topic = picker.result.current.rows.find((row) => row.label === 'topic')
  expect(topic).toBeDefined()
  if (!topic) {
    throw new Error('Missing topic branch row')
  }
  const targetBefore = readFolderRepoRefsRevision(targetId)
  const otherBefore = readFolderRepoRefsRevision(otherId)
  const notifications = vi.fn()
  const unsubscribe = subscribeFolderRepoRefs(notifications)
  try {
    await act(async () => {
      await picker.result.current.select(topic)
    })
  } finally {
    unsubscribe()
  }
  expect(client.switchRuntimeGitBranch).toHaveBeenCalledTimes(1)
  expect(readFolderRepoRefsRevision(targetId)).toBe(targetBefore + 1)
  expect(readFolderRepoRefsRevision(otherId)).toBe(otherBefore)
  expect(notifications).toHaveBeenCalledTimes(1)

  client.switchRuntimeGitBranch.mockRejectedValueOnce(new Error('checkout failed'))
  act(() => picker.result.current.setOpen(true))
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  const failedRow = picker.result.current.rows.find((row) => row.label === 'topic')
  expect(failedRow).toBeDefined()
  if (!failedRow) {
    throw new Error('Missing topic branch row after reopen')
  }
  const notificationsOnFailure = vi.fn()
  const unsubscribeFailure = subscribeFolderRepoRefs(notificationsOnFailure)
  const targetBeforeFailure = readFolderRepoRefsRevision(targetId)
  try {
    await act(async () => {
      await picker.result.current.select(failedRow)
    })
  } finally {
    unsubscribeFailure()
  }
  expect(client.toastError).toHaveBeenCalledTimes(1)
  expect(readFolderRepoRefsRevision(targetId)).toBe(targetBeforeFailure)
  expect(readFolderRepoRefsRevision(otherId)).toBe(otherBefore)
  expect(notificationsOnFailure).not.toHaveBeenCalled()
})

it('creates a branch in the nested repo only and invalidates just that repo', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const targetId = createFolderNestedGitSelector('folder:branch-create', 'target')
  const otherId = createFolderNestedGitSelector('folder:branch-create', 'other')
  client.searchRuntimeRemoteBranches.mockResolvedValue({ refs: [], truncated: false })
  client.listRuntimeGitBranches.mockResolvedValue({ current: 'main', branches: ['main'] })
  client.switchRuntimeGitBranch.mockResolvedValueOnce({ ok: true, branch: 'feature/new' })
  const pickerOptions: BranchPickerOptions = {
    ...options,
    context: { target: { kind: 'local' }, worktreeId: targetId, worktreePath: '/repo/target' }
  }
  const picker = renderHook(() => useBranchPicker(pickerOptions))
  act(() => picker.result.current.setOpen(true))
  await act(() => vi.advanceTimersByTimeAsync(500))
  act(() => picker.result.current.setQuery('feature/new'))
  await act(() => vi.advanceTimersByTimeAsync(500))
  const createRow = picker.result.current.rows.find((row) => row.target.kind === 'new')
  expect(createRow?.label).toBe('feature/new')
  if (!createRow) {
    throw new Error('Missing create branch row')
  }
  const targetBefore = readFolderRepoRefsRevision(targetId)
  const otherBefore = readFolderRepoRefsRevision(otherId)
  const notifications = vi.fn()
  const unsubscribe = subscribeFolderRepoRefs(notifications)
  try {
    await act(async () => {
      await picker.result.current.select(createRow)
    })
  } finally {
    unsubscribe()
  }
  expect(client.switchRuntimeGitBranch).toHaveBeenCalledTimes(1)
  expect(client.switchRuntimeGitBranch).toHaveBeenCalledWith(
    expect.anything(),
    {
      kind: 'new',
      name: 'feature/new'
    },
    'This computer'
  )
  expect(readFolderRepoRefsRevision(targetId)).toBe(targetBefore + 1)
  expect(readFolderRepoRefsRevision(otherId)).toBe(otherBefore)
  expect(notifications).toHaveBeenCalledTimes(1)
})

it('keeps the picker open with the terminal checkout highlighted and preserves the search query', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  client.searchRuntimeRemoteBranches.mockResolvedValue({ refs: [], truncated: false })
  client.listRuntimeGitBranches
    .mockResolvedValueOnce({ current: 'main', branches: ['main', 'feature/login'] })
    .mockResolvedValueOnce({ current: 'feature/login', branches: ['main', 'feature/login'] })
  const picker = renderHook(({ branch }) => useBranchPicker({ ...options, branch }), {
    initialProps: { branch: 'main' }
  })
  act(() => picker.result.current.setOpen(true))
  act(() => picker.result.current.setQuery('feature'))
  await act(() => vi.advanceTimersByTimeAsync(500))
  expect(picker.result.current.open).toBe(true)
  expect(picker.result.current.rows.find((row) => row.current)?.label).toBe('main')

  // Another surface checked out the branch in a terminal; the open picker only sees the new HEAD prop.
  picker.rerender({ branch: 'feature/login' })
  await act(() => vi.advanceTimersByTimeAsync(500))

  expect(client.switchRuntimeGitBranch).not.toHaveBeenCalled()
  expect(client.listRuntimeGitBranches).toHaveBeenCalledTimes(2)
  expect(picker.result.current.open).toBe(true)
  expect(picker.result.current.query).toBe('feature')
  const localRows = picker.result.current.rows.filter((row) => row.target.kind === 'local')
  expect(localRows.map((row) => [row.label, Boolean(row.current)])).toEqual([
    ['feature/login', true]
  ])
  act(() => picker.result.current.setQuery(''))
  const allRows = picker.result.current.rows.filter((row) => row.target.kind === 'local')
  expect(allRows.map((row) => [row.label, Boolean(row.current)])).toEqual([
    ['feature/login', true],
    ['main', false]
  ])
})
