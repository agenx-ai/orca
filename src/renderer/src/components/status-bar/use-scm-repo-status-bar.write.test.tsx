// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import type { SourceControlScope } from '@/components/right-sidebar/source-control/panel/worktree-scope'
import { GitGraphHistoryController } from '@/components/editor/git-graph/git-graph-history-controller'
import { GIT_GRAPH_REFRESH_EVENT } from '@/lib/source-control/graph/git-graph-refresh-event'
import { gitGraphTabId } from '@/lib/source-control/graph/git-graph-tab'
import { selectScmScopeKey, useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { useAppStore } from '@/store/index'
import { ScmRepoStatusSegment } from './ScmRepoStatusSegment'

const mocks = vi.hoisted(() => ({
  getStatus: vi.fn(),
  getHistory: vi.fn(),
  fetchGit: vi.fn(),
  getUpstream: vi.fn(),
  pullGit: vi.fn(),
  pushGit: vi.fn()
}))

vi.mock('@/runtime/source-control/git/runtime-git-status-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRuntimeGitStatus: mocks.getStatus,
  getRuntimeGitHistory: mocks.getHistory
}))
vi.mock('@/runtime/source-control/git/runtime-git-sync-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchRuntimeGit: mocks.fetchGit,
  getRuntimeGitUpstreamStatus: mocks.getUpstream,
  pullRuntimeGit: mocks.pullGit,
  pushRuntimeGit: mocks.pushGit
}))

const WORKTREE_ID = 'repo::/a'

const SCOPE: SourceControlScope = {
  worktreeId: WORKTREE_ID,
  repoId: 'repo',
  executionHostId: 'local',
  attachedAt: 0,
  placementWorkspaceId: WORKTREE_ID,
  repo: { id: 'repo', path: '/a', displayName: 'a', badgeColor: '', addedAt: 0 },
  worktree: makeWorktree({
    id: WORKTREE_ID,
    repoId: 'repo',
    path: '/a',
    head: 'head1',
    hostId: 'local'
  }),
  gitCopy: {
    worktreeId: WORKTREE_ID,
    hostId: 'local',
    connectionId: undefined,
    transport: { kind: 'local' }
  }
}

const REPO: ScmRepo = {
  key: 'local::a',
  origin: 'workspace',
  kind: 'repository',
  scope: SCOPE,
  worktreeId: WORKTREE_ID,
  worktreePath: '/a',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'a',
  pathLabel: 'a',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: true,
  nested: null,
  initialBranch: 'main'
}

const STATUS_RESULT = {
  entries: [],
  conflictOperation: 'unknown' as const,
  head: 'head1',
  branch: 'refs/heads/main',
  upstreamStatus: { hasUpstream: true, ahead: 1, behind: 0 }
}

function historyResult(id: string) {
  return {
    items: [{ id, parentIds: [], subject: `commit ${id}`, message: `commit ${id}` }],
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50
  }
}

function setStore(): void {
  useAppStore.setState({
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: 'local',
    repos: [{ ...SCOPE.repo, executionHostId: 'local' }],
    worktreesByRepo: { repo: [SCOPE.worktree] },
    gitStatusByWorktree: { [WORKTREE_ID]: [] },
    gitStatusHeadByWorktree: { [WORKTREE_ID]: 'head1' },
    gitStatusBranchByWorktree: { [WORKTREE_ID]: 'refs/heads/main' },
    gitConflictOperationByWorktree: { [WORKTREE_ID]: 'unknown' },
    remoteStatusesByWorktree: {
      [WORKTREE_ID]: { hasUpstream: true, upstreamName: 'origin/main', ahead: 1, behind: 0 }
    },
    remoteOperations: [],
    runtimeStatusByEnvironmentId: new Map(),
    runtimeEnvironments: [],
    rightSidebarOpen: false,
    rightSidebarEffectiveTab: 'source-control'
  })
  const scopeKey = selectScmScopeKey(useAppStore.getState())
  useScmViewStore.setState({
    scopeKey,
    persistKey: null,
    repos: [REPO],
    requestedSelection: [REPO.key],
    requestedActive: REPO.key,
    anchorKey: null
  })
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
  mocks.getStatus.mockReset().mockResolvedValue(STATUS_RESULT)
  mocks.getHistory.mockReset()
  mocks.fetchGit.mockReset().mockResolvedValue(undefined)
  mocks.getUpstream.mockReset().mockResolvedValue({ hasUpstream: true, ahead: 0, behind: 0 })
  mocks.pullGit.mockReset().mockResolvedValue({})
  mocks.pushGit.mockReset().mockResolvedValue(undefined)
  setStore()
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
})

describe('status bar write with Source Control panel closed', () => {
  it('reads repo status once and refreshes an attached Git Graph view after a status-bar sync lands', async () => {
    mocks.getHistory
      .mockResolvedValueOnce(historyResult('before'))
      .mockResolvedValueOnce(historyResult('after'))

    const controller = new GitGraphHistoryController(
      WORKTREE_ID,
      gitGraphTabId(WORKTREE_ID, 'local')
    )
    const detachGraph = controller.attach()
    const events: Event[] = []
    const refreshed = Promise.withResolvers<Event>()
    const onRefresh = (event: Event): void => {
      events.push(event)
      refreshed.resolve(event)
    }
    window.addEventListener(GIT_GRAPH_REFRESH_EVENT, onRefresh)

    const statusReadStarted = Promise.withResolvers<void>()
    mocks.getStatus.mockImplementationOnce(() => {
      statusReadStarted.resolve()
      return Promise.resolve(STATUS_RESULT)
    })

    try {
      await act(async () => {
        await controller.settledResult()
      })
      expect(mocks.getHistory).toHaveBeenCalledTimes(1)
      expect(controller.view.getState().result?.items[0]?.id).toBe('before')

      render(
        <TooltipProvider>
          <ScmRepoStatusSegment />
        </TooltipProvider>
      )
      expect(useAppStore.getState().rightSidebarOpen).toBe(false)
      expect(mocks.getStatus).not.toHaveBeenCalled()

      const syncButton = screen.getByRole('button', { name: /Sync/ })
      fireEvent.click(syncButton)
      await waitFor(() => expect(mocks.fetchGit).toHaveBeenCalledTimes(1))

      const event = await act(async () => {
        const received = await refreshed.promise
        await statusReadStarted.promise
        await controller.settledResult()
        return received
      })
      expect(events).toHaveLength(1)
      expect(event instanceof CustomEvent && event.detail).toBe(WORKTREE_ID)

      expect(mocks.getStatus).toHaveBeenCalledTimes(1)
      expect(mocks.getStatus).toHaveBeenCalledWith(
        {
          target: { kind: 'local' },
          worktreeId: WORKTREE_ID,
          worktreePath: '/a',
          connectionId: undefined
        },
        expect.objectContaining({ admissionTier: 'interactive' })
      )
      expect(mocks.getHistory).toHaveBeenCalledTimes(2)
      expect(controller.view.getState().result?.items[0]?.id).toBe('after')
      expect(useAppStore.getState().gitStatusByWorktree[WORKTREE_ID]).toEqual([])
    } finally {
      window.removeEventListener(GIT_GRAPH_REFRESH_EVENT, onRefresh)
      detachGraph()
      controller.dispose()
    }
  })
})
