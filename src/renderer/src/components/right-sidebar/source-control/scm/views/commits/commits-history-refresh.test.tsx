// @vitest-environment happy-dom
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitHistoryResult } from '../../../../../../../../shared/git/history/git-history-types'
import { ScmPaneCollapsedContext } from '../../panes/scm-pane-collapsed'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useCommitsHistory } from './use-commits-history'

const mocks = vi.hoisted(() => ({
  getRuntimeGitHistory: vi.fn(),
  contactListeners: new Map<string, () => void>()
}))

vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitHistory: mocks.getRuntimeGitHistory
}))
vi.mock('@/runtime/hosts/connections/runtime-host-contact-regained', () => ({
  subscribeRuntimeHostContactRegained: (environmentId: string, listener: () => void) => {
    mocks.contactListeners.set(environmentId, listener)
    return () => {
      mocks.contactListeners.delete(environmentId)
    }
  }
}))
vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return {
    useAppStore: create(() => ({
      gitStatusByWorktree: {},
      gitStatusHeadByWorktree: {},
      gitStatusBranchByWorktree: {},
      gitStatusHugeByWorktree: {},
      remoteStatusesByWorktree: {}
    }))
  }
})

function repo(overrides: Partial<ScmRepo> = {}): ScmRepo {
  return {
    key: 'local::commits-refresh',
    worktreeId: 'wt-commits-refresh',
    worktreePath: '/work/commits-refresh',
    origin: 'workspace',
    kind: 'repository',
    scope: null,
    executionHostId: 'local',
    target: { kind: 'local' },
    connectionId: null,
    name: 'commits-refresh',
    pathLabel: 'commits-refresh',
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: null,
    initialBranch: 'main',
    ...overrides
  }
}

function page(subject: string): GitHistoryResult {
  return {
    items: [{ id: subject, parentIds: [], subject, message: subject }],
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50,
    skip: 0,
    historyToken: 'snapshot-1'
  }
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  mocks.getRuntimeGitHistory.mockReset()
  mocks.contactListeners.clear()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('commits refresh wake and disconnect recovery', () => {
  it('keeps a Views refresh made while collapsed until the Commits pane becomes readable', async () => {
    mocks.getRuntimeGitHistory.mockResolvedValue(page('refreshed'))
    const target = repo()
    let latest: ReturnType<typeof useCommitsHistory> | null = null
    const readLatest = (): ReturnType<typeof useCommitsHistory> | null => latest
    function Probe({ refreshRevision }: { refreshRevision: number }): React.JSX.Element {
      latest = useCommitsHistory(target, refreshRevision)
      return <span />
    }
    function Harness({
      collapsed,
      refreshRevision
    }: {
      collapsed: boolean
      refreshRevision: number
    }): React.JSX.Element {
      return (
        <ScmPaneCollapsedContext.Provider value={collapsed}>
          <Probe refreshRevision={refreshRevision} />
        </ScmPaneCollapsedContext.Provider>
      )
    }
    const view = render(<Harness collapsed refreshRevision={0} />)
    await flush()
    expect(mocks.getRuntimeGitHistory).not.toHaveBeenCalled()

    view.rerender(<Harness collapsed refreshRevision={1} />)
    view.rerender(<Harness collapsed refreshRevision={2} />)
    await flush()
    expect(mocks.getRuntimeGitHistory).not.toHaveBeenCalled()

    view.rerender(<Harness collapsed={false} refreshRevision={2} />)
    await flush()
    expect(mocks.getRuntimeGitHistory).toHaveBeenCalledTimes(1)
    expect(mocks.getRuntimeGitHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ worktreeId: target.worktreeId }),
      expect.objectContaining({ wakeWslDistro: true })
    )
    expect(readLatest()?.result?.items[0]?.subject).toBe('refreshed')

    view.rerender(<Harness collapsed refreshRevision={3} />)
    await flush()
    expect(mocks.getRuntimeGitHistory).toHaveBeenCalledTimes(1)
    view.rerender(<Harness collapsed={false} refreshRevision={3} />)
    await flush()
    expect(mocks.getRuntimeGitHistory).toHaveBeenCalledTimes(2)
    expect(mocks.getRuntimeGitHistory).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ wakeWslDistro: true })
    )
  })

  it('does not wake a stopped distro on an ordinary visible load', async () => {
    mocks.getRuntimeGitHistory.mockResolvedValue(page('ordinary'))
    const target = repo()
    const { result } = renderHook(() => useCommitsHistory(target, 0), {
      wrapper: ({ children }) => (
        <ScmPaneCollapsedContext.Provider value={false}>
          {children}
        </ScmPaneCollapsedContext.Provider>
      )
    })
    await flush()
    expect(mocks.getRuntimeGitHistory).toHaveBeenCalledTimes(1)
    expect(mocks.getRuntimeGitHistory).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.not.objectContaining({ wakeWslDistro: true })
    )
    expect(result.current.result?.items[0]?.subject).toBe('ordinary')
  })

  it('reloads Commits after a failed read when host contact returns, and not after a successful read', async () => {
    const target = repo({
      key: 'env:hub::commits',
      executionHostId: 'runtime:hub',
      target: { kind: 'environment', environmentId: 'hub' }
    })
    mocks.getRuntimeGitHistory
      .mockRejectedValueOnce(new Error('host offline'))
      .mockResolvedValueOnce(page('recovered'))
    const { result } = renderHook(() => useCommitsHistory(target, 0), {
      wrapper: ({ children }) => (
        <ScmPaneCollapsedContext.Provider value={false}>
          {children}
        </ScmPaneCollapsedContext.Provider>
      )
    })
    await flush()
    expect(result.current.error).toBe('host offline')
    expect(mocks.getRuntimeGitHistory).toHaveBeenCalledTimes(1)

    const listener = mocks.contactListeners.get('hub')
    expect(listener).toBeDefined()
    await act(async () => {
      listener?.()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.error).toBeNull()
    expect(result.current.result?.items[0]?.subject).toBe('recovered')
    expect(mocks.getRuntimeGitHistory).toHaveBeenCalledTimes(2)

    await act(async () => {
      listener?.()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.getRuntimeGitHistory).toHaveBeenCalledTimes(2)
  })
})
