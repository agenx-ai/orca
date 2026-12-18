// @vitest-environment happy-dom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { RuntimeGitLocalBranches } from '../../../../../../shared/worktree/catalog/runtime-worktree-contracts'
import type { BranchPickerOptions } from './use-branch-picker'

const client = vi.hoisted(() => ({
  listRuntimeGitBranches: vi.fn<() => Promise<RuntimeGitLocalBranches>>(),
  searchRuntimeRemoteBranches: vi.fn<() => Promise<unknown>>(),
  searchRuntimeWorktreeRemoteBranches: vi.fn<() => Promise<unknown>>(),
  switchRuntimeGitBranch: vi.fn<() => Promise<{ ok: true; branch: string }>>()
}))
vi.mock('@/runtime/source-control/git/runtime-git-branch-client', () => ({
  listRuntimeGitBranches: client.listRuntimeGitBranches,
  searchRuntimeRemoteBranches: client.searchRuntimeRemoteBranches,
  searchRuntimeWorktreeRemoteBranches: client.searchRuntimeWorktreeRemoteBranches,
  switchRuntimeGitBranch: client.switchRuntimeGitBranch,
  branchSwitchExistingBranch: () => null
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  }
}))

const { useBranchPicker } = await import('./use-branch-picker')
const { BranchUpstreamBadge } = await import('./branch-upstream-badge')

const route = {
  target: { kind: 'local' as const },
  worktreeId: 'wt-target',
  worktreePath: '/repo/target'
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  client.listRuntimeGitBranches.mockReset()
  client.searchRuntimeRemoteBranches.mockReset()
  client.searchRuntimeWorktreeRemoteBranches.mockReset()
  client.switchRuntimeGitBranch.mockReset()
})

it('reads branches and searches remote refs for the target worktree and keeps gone upstreams', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  client.listRuntimeGitBranches.mockResolvedValue({
    current: 'main',
    branches: ['main', 'topic'],
    upstreams: {
      topic: { name: 'origin/topic', ahead: 2, behind: 1, gone: true }
    }
  })
  client.searchRuntimeRemoteBranches.mockResolvedValue({ refs: [], truncated: false })
  const options: BranchPickerOptions = {
    branch: 'main',
    context: route,
    repoId: 'repo',
    hostId: 'local',
    hostLabel: 'This computer',
    workspaceLabel: 'repo',
    workspaces: new Map(),
    onOpenWorkspace: () => {},
    onSwitched: () => {}
  }
  const picker = renderHook(() => useBranchPicker(options))
  act(() => picker.result.current.setOpen(true))
  await act(async () => {
    await Promise.resolve()
  })
  await act(() => vi.advanceTimersByTimeAsync(500))

  expect(client.listRuntimeGitBranches).toHaveBeenCalledWith(route)
  expect(client.searchRuntimeRemoteBranches).toHaveBeenCalledWith(route, 'repo', '')
  const topic = picker.result.current.rows.find((row) => row.label === 'topic')
  expect(topic?.upstream).toEqual({ name: 'origin/topic', ahead: 2, behind: 1, gone: true })
})

it('labels gone upstreams and renders both ahead and behind counts on the badge', () => {
  const { unmount } = render(
    <BranchUpstreamBadge upstream={{ name: 'origin/topic', ahead: 0, behind: 0, gone: true }} />
  )
  expect(screen.getByText('gone')).toBeDefined()
  expect(screen.getByLabelText('Upstream origin/topic is gone')).toBeDefined()
  unmount()

  render(<BranchUpstreamBadge upstream={{ name: 'origin/main', ahead: 2, behind: 3 }} />)
  const badge = screen.getByLabelText('2 ahead, 3 behind origin/main')
  expect(badge.textContent).toBe('23')
  expect(badge.querySelectorAll('svg')).toHaveLength(2)
})
