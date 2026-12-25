// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const noScope = (): Record<string, unknown> | null => null
  const state: { activeWorktreeId: string | null } = { activeWorktreeId: 'folder-wt' }
  return {
    scope: noScope(),
    continueGit: vi.fn(async () => ({ outcome: 'completed' })),
    abortGit: vi.fn(async () => ({ outcome: 'completed' })),
    refresh: vi.fn(async () => {}),
    resolveCopy: vi.fn((): unknown => null),
    state
  }
})
vi.mock('@/i18n/i18n', () => ({
  getIntlLocale: () => 'en-US',
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
}))
vi.mock('@/runtime/source-control/git/git-commit-actions-capability', () => ({
  useGitCommitActionsSupport: () => ({ supported: true }),
  gitCommitActionsSupported: async () => true
}))
vi.mock('@/runtime/source-control/git/runtime-git-commit-actions-client', () => ({
  sequencerContinueRuntimeGit: mocks.continueGit,
  sequencerAbortRuntimeGit: mocks.abortGit
}))
vi.mock('../sync/git-status-refresh', () => ({ refreshGitStatusForWorktree: mocks.refresh }))
vi.mock('../panel/worktree-scope', () => ({ useSourceControlScope: () => mocks.scope }))
vi.mock('./use-worktree-context', () => ({
  useSourceControlWorktreeContext: () => ({
    activeWorktreeId: 'nested:folder-wt:sub',
    worktreePath: '/work/folder/sub',
    activeRepoTarget: { kind: 'local' },
    activeRepoExecutionHostId: null
  })
}))
vi.mock('@/lib/workspace/ownership/worktree-git-copy', () => ({
  resolveWorktreeGitCopyNow: mocks.resolveCopy,
  worktreeCopyPushTarget: () => undefined
}))
vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => mocks.state, subscribe: () => () => {} }
}))

import { useSequencerRecovery } from './use-sequencer-recovery'

const NESTED = 'nested:folder-wt:sub'
const TRANSPORT = { kind: 'local' as const }

afterEach(() => {
  cleanup()
  mocks.scope = null
  mocks.continueGit.mockClear()
  mocks.abortGit.mockClear()
  mocks.refresh.mockClear()
  mocks.resolveCopy.mockReset()
  mocks.resolveCopy.mockReturnValue(null)
})

function renderRecovery() {
  return renderHook(() =>
    useSequencerRecovery({ worktreeId: NESTED, operation: 'cherry-pick', disabled: false })
  )
}

it("continues and aborts a folder's nested repo on its own Git route, not the selected workspace's", async () => {
  // The folder workspace stays globally selected; the nested repo is only the section's scope.
  mocks.scope = {
    worktreeId: NESTED,
    executionHostId: 'local',
    placementWorkspaceId: 'folder-wt',
    gitCopy: { worktreeId: NESTED, hostId: 'local', connectionId: undefined, transport: TRANSPORT }
  }
  const { result } = renderRecovery()
  await act(() => result.current.run('continue'))
  expect(mocks.continueGit).toHaveBeenCalledWith(
    {
      target: TRANSPORT,
      worktreeId: NESTED,
      worktreePath: '/work/folder/sub',
      connectionId: undefined
    },
    'cherry-pick'
  )
  expect(mocks.refresh).toHaveBeenCalledWith(expect.objectContaining({ worktreeId: NESTED }))
  await act(() => result.current.run('abort', { confirmed: true, expectedRunIdentity: 'run-1' }))
  expect(mocks.abortGit).toHaveBeenCalledWith(
    expect.objectContaining({ target: TRANSPORT, worktreeId: NESTED }),
    'cherry-pick',
    { expectedRunIdentity: 'run-1' }
  )
  expect(mocks.resolveCopy).not.toHaveBeenCalled()
})

it('still refuses an unscoped panel whose worktree is no longer the selected one', async () => {
  mocks.resolveCopy.mockReturnValue({
    worktreeId: NESTED,
    hostId: null,
    connectionId: undefined,
    transport: TRANSPORT
  })
  const { result } = renderRecovery()
  await act(() => result.current.run('continue'))
  expect(mocks.continueGit).not.toHaveBeenCalled()
})
