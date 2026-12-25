// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import type { SourceControlScope } from '@/components/right-sidebar/source-control/panel/worktree-scope'
import {
  useScmWriteGate,
  ScmWriteGateProvider
} from '@/components/right-sidebar/source-control/scm/repos/scm-write-gate'
import { useScmViewStore, selectScmScopeKey } from '@/lib/source-control/scm-view/scm-view-store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { useAppStore } from '@/store/index'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { runtimeEnvironmentStatusFromSnapshot } from '../../../../shared/remote-runtime/host-status/runtime-host-status'
import { ScmRepoStatusSegment } from './ScmRepoStatusSegment'

const mocks = vi.hoisted(() => ({
  listBranches: vi.fn(),
  switchBranch: vi.fn(),
  searchRemote: vi.fn(),
  getStatus: vi.fn(),
  fetchGit: vi.fn(),
  getUpstream: vi.fn(),
  pullGit: vi.fn(),
  pushGit: vi.fn()
}))

vi.mock('@/runtime/source-control/git/runtime-git-branch-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listRuntimeGitBranches: mocks.listBranches,
  searchRuntimeRemoteBranches: mocks.searchRemote,
  searchRuntimeWorktreeRemoteBranches: mocks.searchRemote,
  switchRuntimeGitBranch: mocks.switchBranch,
  branchSwitchExistingBranch: () => null
}))
vi.mock('@/runtime/source-control/git/runtime-git-status-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRuntimeGitStatus: mocks.getStatus
}))
vi.mock('@/runtime/source-control/git/runtime-git-sync-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchRuntimeGit: mocks.fetchGit,
  getRuntimeGitUpstreamStatus: mocks.getUpstream,
  pullRuntimeGit: mocks.pullGit,
  pushRuntimeGit: mocks.pushGit
}))

const WORKTREE_ID = 'repo:/a'
const LOCAL_HOST = 'local'
const REMOTE_HOST = toRuntimeExecutionHostId('env-1')

const SCOPE: SourceControlScope = {
  worktreeId: WORKTREE_ID,
  repoId: 'repo',
  executionHostId: LOCAL_HOST,
  attachedAt: 0,
  placementWorkspaceId: WORKTREE_ID,
  repo: { id: 'repo', path: '/a', displayName: 'a', badgeColor: '', addedAt: 0 },
  worktree: makeWorktree({ id: WORKTREE_ID, repoId: 'repo', path: '/a', head: 'head1' }),
  gitCopy: {
    worktreeId: WORKTREE_ID,
    hostId: LOCAL_HOST,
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
  executionHostId: LOCAL_HOST,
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

const REMOTE_REPO: ScmRepo = {
  ...REPO,
  key: `${REMOTE_HOST}::a`,
  executionHostId: REMOTE_HOST,
  target: { kind: 'environment', environmentId: 'env-1' },
  scope: {
    ...SCOPE,
    executionHostId: REMOTE_HOST,
    gitCopy: {
      worktreeId: WORKTREE_ID,
      hostId: REMOTE_HOST,
      connectionId: undefined,
      transport: { kind: 'environment', environmentId: 'env-1' }
    }
  }
}

const UNRESOLVED_REPO: ScmRepo = {
  ...REPO,
  target: null
}

const STATUS_RESULT = {
  entries: [],
  conflictOperation: 'unknown' as const,
  head: 'head1',
  branch: 'refs/heads/main',
  upstreamStatus: { hasUpstream: true, ahead: 1, behind: 0 }
}

function setBaseStore(): void {
  useAppStore.setState({
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: LOCAL_HOST,
    repos: [SCOPE.repo],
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
    rightSidebarOpen: true,
    rightSidebarEffectiveTab: 'source-control'
  })
}

function publishRepo(repo: ScmRepo): void {
  const scopeKey = selectScmScopeKey(useAppStore.getState())
  useScmViewStore.setState({
    scopeKey,
    persistKey: null,
    repos: [repo],
    requestedSelection: [repo.key],
    requestedActive: repo.key,
    anchorKey: null
  })
}

function renderSegment(repo: ScmRepo) {
  publishRepo(repo)
  return render(
    <TooltipProvider>
      <ScmRepoStatusSegment />
    </TooltipProvider>
  )
}

async function flush(ticks = 4): Promise<void> {
  await act(async () => {
    for (let index = 0; index < ticks; index += 1) {
      await Promise.resolve()
    }
  })
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
  mocks.listBranches.mockReset().mockResolvedValue({
    current: 'main',
    branches: ['main', 'feature']
  })
  mocks.switchBranch.mockReset().mockResolvedValue({ ok: true, branch: 'feature' })
  mocks.searchRemote
    .mockReset()
    .mockResolvedValue({ namespace: 'remote', refs: [], truncated: false })
  mocks.getStatus.mockReset().mockResolvedValue(STATUS_RESULT)
  mocks.fetchGit.mockReset().mockResolvedValue(undefined)
  mocks.getUpstream.mockReset().mockResolvedValue({ hasUpstream: true, ahead: 1, behind: 0 })
  mocks.pullGit.mockReset().mockResolvedValue({})
  mocks.pushGit.mockReset().mockResolvedValue(undefined)
  setBaseStore()
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
})

async function showTooltip(button: HTMLElement): Promise<string> {
  fireEvent.blur(button)
  fireEvent.keyDown(document, { key: 'Tab' })
  fireEvent.focus(button)
  const tooltip = await screen.findByRole('tooltip')
  return tooltip.textContent ?? ''
}

describe('status bar markers, rebasing label and fallback', () => {
  it('labels the branch with working-tree, staged and rebase markers plus the Rebasing tag', async () => {
    setBaseStore()
    useAppStore.setState({
      gitStatusByWorktree: {
        [WORKTREE_ID]: [
          { path: 'a.txt', area: 'unstaged', status: 'modified' },
          { path: 'b.txt', area: 'staged', status: 'added' }
        ]
      },
      gitConflictOperationByWorktree: { [WORKTREE_ID]: 'rebase' },
      remoteStatusesByWorktree: {
        [WORKTREE_ID]: { hasUpstream: true, upstreamName: 'origin/main', ahead: 0, behind: 0 }
      }
    })
    renderSegment(REPO)

    const branchButton = screen.getByRole('button', { name: 'Switch branch: main' })
    expect(branchButton.textContent).toContain('main*+!')
    expect(branchButton.textContent).toContain('(Rebasing)')
    const syncButton = screen.getByRole('button', { name: 'Sync' })
    expect(await showTooltip(syncButton)).toBe('Sync')
  })

  it('shows an unborn HEAD without markers and offers no sync action', () => {
    setBaseStore()
    useAppStore.setState({
      gitStatusHeadByWorktree: { [WORKTREE_ID]: '(initial)' },
      gitStatusByWorktree: { [WORKTREE_ID]: [] },
      remoteStatusesByWorktree: { [WORKTREE_ID]: { hasUpstream: false, ahead: 0, behind: 0 } }
    })
    renderSegment(REPO)

    const branchButton = screen.getByRole('button', { name: 'Switch branch: main' })
    expect(branchButton.textContent).toBe('main')
    expect(screen.queryByRole('button', { name: /Sync|Publish/ })).toBeNull()
  })

  it('falls back to the ordinary single repo when the Source Control panel never published a list', () => {
    setBaseStore()
    useScmViewStore.setState(useScmViewStore.getInitialState(), true)
    render(
      <TooltipProvider>
        <ScmRepoStatusSegment />
      </TooltipProvider>
    )

    expect(screen.getByRole('button', { name: 'Switch branch: main' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Sync/ })).toBeTruthy()
  })
})

describe('status bar pull, push and target repository', () => {
  it('titles a behind-only action Pull and an ahead-only action Push', async () => {
    setBaseStore()
    useAppStore.setState({
      remoteStatusesByWorktree: {
        [WORKTREE_ID]: { hasUpstream: true, upstreamName: 'origin/main', ahead: 0, behind: 2 }
      }
    })
    const first = renderSegment(REPO)
    const pullButton = screen.getByRole('button', { name: 'Sync 2↓ 0↑' })
    expect(await showTooltip(pullButton)).toBe('Pull 2 commits')
    first.unmount()

    setBaseStore()
    useAppStore.setState({
      remoteStatusesByWorktree: {
        [WORKTREE_ID]: { hasUpstream: true, upstreamName: 'origin/main', ahead: 1, behind: 0 }
      }
    })
    const second = renderSegment(REPO)
    const pushButton = screen.getByRole('button', { name: 'Sync 0↓ 1↑' })
    expect(await showTooltip(pushButton)).toBe('Push 1 commit')
    second.unmount()
  })

  it('runs the sync on the focused repository when another repository is selected and active', async () => {
    setBaseStore()
    const secondWorktreeId = 'repo:/b'
    const secondWorktree = makeWorktree({
      id: secondWorktreeId,
      repoId: 'repo',
      path: '/b',
      head: 'head2'
    })
    useAppStore.setState({
      activeWorktreeId: secondWorktreeId,
      activeWorkspaceExecutionHostId: LOCAL_HOST,
      worktreesByRepo: { repo: [SCOPE.worktree, secondWorktree] },
      gitStatusByWorktree: { [WORKTREE_ID]: [], [secondWorktreeId]: [] },
      gitStatusHeadByWorktree: { [WORKTREE_ID]: 'head1', [secondWorktreeId]: 'head2' },
      gitStatusBranchByWorktree: {
        [WORKTREE_ID]: 'refs/heads/main',
        [secondWorktreeId]: 'refs/heads/main'
      },
      remoteStatusesByWorktree: {
        [WORKTREE_ID]: { hasUpstream: true, upstreamName: 'origin/main', ahead: 1, behind: 0 },
        [secondWorktreeId]: { hasUpstream: true, upstreamName: 'origin/main', ahead: 2, behind: 0 }
      }
    })
    const second: ScmRepo = {
      ...REPO,
      key: 'local::b',
      worktreeId: secondWorktreeId,
      worktreePath: '/b',
      name: 'b',
      pathLabel: 'b',
      scope: {
        ...SCOPE,
        worktreeId: secondWorktreeId,
        worktree: secondWorktree,
        placementWorkspaceId: secondWorktreeId,
        gitCopy: {
          worktreeId: secondWorktreeId,
          hostId: LOCAL_HOST,
          connectionId: undefined,
          transport: { kind: 'local' }
        }
      }
    }
    renderSegment(second)

    fireEvent.click(screen.getByRole('button', { name: 'Sync 0↓ 2↑' }))
    await waitFor(() => expect(mocks.fetchGit).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(mocks.pushGit).toHaveBeenCalledTimes(1))

    expect(mocks.fetchGit).toHaveBeenCalledTimes(1)
    expect(mocks.fetchGit).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: secondWorktreeId, worktreePath: '/b' }),
      undefined,
      true
    )
    expect(mocks.pullGit).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: secondWorktreeId, worktreePath: '/b' }),
      undefined,
      true
    )
    expect(mocks.pushGit).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: secondWorktreeId, worktreePath: '/b' }),
      { pushTarget: undefined }
    )
  })

  it('runs a pull-only click and a push-only click against the displayed repository', async () => {
    setBaseStore()
    useAppStore.setState({
      remoteStatusesByWorktree: {
        [WORKTREE_ID]: { hasUpstream: true, upstreamName: 'origin/main', ahead: 0, behind: 2 }
      }
    })
    mocks.getUpstream.mockResolvedValue({ hasUpstream: true, ahead: 0, behind: 0 })
    const first = renderSegment(REPO)
    fireEvent.click(screen.getByRole('button', { name: 'Sync 2↓ 0↑' }))
    await waitFor(() => expect(mocks.fetchGit).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(mocks.pullGit).toHaveBeenCalledTimes(1))
    await flush(12)
    expect(mocks.fetchGit).toHaveBeenCalledTimes(1)
    expect(mocks.pullGit).toHaveBeenCalledTimes(1)
    expect(mocks.pushGit).not.toHaveBeenCalled()
    first.unmount()
    mocks.fetchGit.mockClear()
    mocks.pullGit.mockClear()
    mocks.pushGit.mockClear()

    setBaseStore()
    useAppStore.setState({
      remoteStatusesByWorktree: {
        [WORKTREE_ID]: { hasUpstream: true, upstreamName: 'origin/main', ahead: 1, behind: 0 }
      }
    })
    mocks.getUpstream.mockResolvedValue({ hasUpstream: true, ahead: 1, behind: 0 })
    renderSegment(REPO)
    fireEvent.click(screen.getByRole('button', { name: 'Sync 0↓ 1↑' }))
    await waitFor(() => expect(mocks.fetchGit).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(mocks.pullGit).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(mocks.pushGit).toHaveBeenCalledTimes(1))
    expect(mocks.fetchGit).toHaveBeenCalledTimes(1)
    expect(mocks.pullGit).toHaveBeenCalledTimes(1)
    expect(mocks.pushGit).toHaveBeenCalledTimes(1)
    expect(mocks.pushGit).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: WORKTREE_ID, worktreePath: '/a' }),
      { pushTarget: undefined }
    )
  })
})

describe('status bar branch picker and write gates', () => {
  it('opens the branch picker from the status bar branch button and switches to the chosen branch', async () => {
    renderSegment(REPO)

    const branchButton = screen.getByRole('button', { name: 'Switch branch: main' })
    expect(branchButton.getAttribute('aria-disabled')).toBeNull()

    fireEvent.click(branchButton)
    await flush()

    expect(mocks.listBranches).toHaveBeenCalledWith(
      { target: { kind: 'local' }, worktreeId: WORKTREE_ID, worktreePath: '/a' },
      true
    )
    const featureOption = await screen.findByRole('option', { name: 'feature' })
    fireEvent.click(featureOption)
    await flush(8)

    expect(mocks.switchBranch).toHaveBeenCalledTimes(1)
    expect(mocks.switchBranch).toHaveBeenCalledWith(
      { target: { kind: 'local' }, worktreeId: WORKTREE_ID, worktreePath: '/a' },
      { kind: 'local', name: 'feature' },
      'Local Linux'
    )
    expect(screen.queryByRole('option', { name: 'feature' })).toBeNull()
  })

  it('disables branch and sync controls when the paired host is disconnected and issues no write', async () => {
    setBaseStore()
    useAppStore.setState({
      activeWorkspaceExecutionHostId: REMOTE_HOST,
      repos: [{ ...SCOPE.repo, executionHostId: REMOTE_HOST }],
      worktreesByRepo: {
        repo: [{ ...SCOPE.worktree, hostId: REMOTE_HOST }]
      },
      runtimeStatusByEnvironmentId: new Map([
        [
          'env-1',
          runtimeEnvironmentStatusFromSnapshot({
            environmentId: 'env-1',
            pairingRevision: 1,
            sequence: 1,
            checkedAt: 0,
            transport: 'disconnected',
            verification: 'verified',
            status: null
          })
        ]
      ])
    })
    renderSegment(REMOTE_REPO)

    const branchButton = screen.getByRole('button', { name: 'Switch branch: main' })
    expect(branchButton.getAttribute('aria-disabled')).toBe('true')
    expect(branchButton.getAttribute('aria-describedby')).not.toBeNull()
    expect(
      document.getElementById(branchButton.getAttribute('aria-describedby') ?? '')?.textContent
    ).toBe('The host is disconnected. Reconnect to manage repositories.')

    const syncButton = screen.getByRole('button', { name: /Sync/ })
    expect(syncButton.getAttribute('aria-disabled')).toBe('true')

    fireEvent.click(branchButton)
    fireEvent.click(syncButton)
    await flush()

    expect(mocks.listBranches).not.toHaveBeenCalled()
    expect(mocks.switchBranch).not.toHaveBeenCalled()
    expect(mocks.fetchGit).not.toHaveBeenCalled()
    expect(mocks.pullGit).not.toHaveBeenCalled()
    expect(mocks.pushGit).not.toHaveBeenCalled()
  })

  it('disables branch and sync controls while the folder scan root is unconfirmed and restores once confirmed', async () => {
    renderSegment({ ...REPO, rootVerified: false })

    const reason =
      "Confirming this folder's location. Repository actions are unavailable until it is confirmed."
    const branchButton = screen.getByRole('button', { name: 'Switch branch: main' })
    expect(branchButton.getAttribute('aria-disabled')).toBe('true')
    expect(
      document.getElementById(branchButton.getAttribute('aria-describedby') ?? '')?.textContent
    ).toBe(reason)
    const syncButton = screen.getByRole('button', { name: /Sync/ })
    expect(syncButton.getAttribute('aria-disabled')).toBe('true')

    fireEvent.click(branchButton)
    fireEvent.click(syncButton)
    await flush()
    expect(mocks.listBranches).not.toHaveBeenCalled()
    expect(mocks.switchBranch).not.toHaveBeenCalled()
    expect(mocks.fetchGit).not.toHaveBeenCalled()
    expect(mocks.pullGit).not.toHaveBeenCalled()
    expect(mocks.pushGit).not.toHaveBeenCalled()

    act(() => {
      publishRepo(REPO)
    })
    expect(
      screen.getByRole('button', { name: 'Switch branch: main' }).getAttribute('aria-disabled')
    ).toBeNull()
    expect(screen.getByRole('button', { name: /Sync/ }).getAttribute('aria-disabled')).toBeNull()
  })

  it('disables the branch write entry when the workspace target is unresolved', async () => {
    renderSegment(UNRESOLVED_REPO)

    const branchButton = screen.getByRole('button', { name: 'Switch branch: main' })
    expect(branchButton.getAttribute('aria-disabled')).toBe('true')
    const syncButton = screen.getByRole('button', { name: /Sync/ })
    expect(syncButton.getAttribute('aria-disabled')).toBe('true')

    fireEvent.click(branchButton)
    fireEvent.click(syncButton)
    await flush()

    expect(mocks.listBranches).not.toHaveBeenCalled()
    expect(mocks.switchBranch).not.toHaveBeenCalled()
    expect(mocks.fetchGit).not.toHaveBeenCalled()
    expect(mocks.pullGit).not.toHaveBeenCalled()
    expect(mocks.pushGit).not.toHaveBeenCalled()
  })

  it('rejects a second sync click while a write is in flight and sends only one runtime write', async () => {
    const pendingFetch = Promise.withResolvers<void>()
    mocks.fetchGit.mockReturnValueOnce(pendingFetch.promise)
    renderSegment(REPO)

    const syncButton = screen.getByRole('button', { name: /Sync/ })
    expect(syncButton.getAttribute('aria-disabled')).toBeNull()

    fireEvent.click(syncButton)
    await waitFor(() => {
      expect(mocks.fetchGit).toHaveBeenCalledTimes(1)
      expect(useAppStore.getState().remoteOperations).toHaveLength(1)
    })

    const busySyncButton = screen.getByRole('button', { name: /Sync/ })
    expect(busySyncButton.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(busySyncButton)
    await act(async () => {
      await Promise.resolve()
    })

    expect(mocks.fetchGit).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().remoteOperations).toHaveLength(1)

    pendingFetch.resolve()
    await waitFor(() => expect(useAppStore.getState().remoteOperations).toHaveLength(0))

    expect(mocks.fetchGit).toHaveBeenCalledTimes(1)
  })

  it('ScmWriteGateProvider marks writes unwritable while the repo host is disconnected and allows them after reconnect', async () => {
    function GateProbe(): React.JSX.Element {
      const gate = useScmWriteGate()
      return <span data-testid="gate">{`${gate.writable}|${gate.reason ?? ''}`}</span>
    }

    setBaseStore()
    useAppStore.setState({
      runtimeStatusByEnvironmentId: new Map([
        [
          'env-1',
          runtimeEnvironmentStatusFromSnapshot({
            environmentId: 'env-1',
            pairingRevision: 1,
            sequence: 1,
            checkedAt: 0,
            transport: 'disconnected',
            verification: 'verified',
            status: null
          })
        ]
      ])
    })
    render(
      <ScmWriteGateProvider repo={REMOTE_REPO}>
        <GateProbe />
      </ScmWriteGateProvider>
    )

    expect(screen.getByTestId('gate').textContent).toBe(
      'false|The host is disconnected. Reconnect to manage repositories.'
    )

    act(() => {
      useAppStore.setState({
        runtimeStatusByEnvironmentId: new Map([
          [
            'env-1',
            runtimeEnvironmentStatusFromSnapshot({
              environmentId: 'env-1',
              pairingRevision: 1,
              sequence: 2,
              checkedAt: 1,
              transport: 'ready',
              verification: 'verified',
              status: {
                runtimeId: 'remote',
                rendererGraphEpoch: 0,
                graphStatus: 'ready',
                authoritativeWindowId: null,
                liveTabCount: 0,
                liveLeafCount: 0
              }
            })
          ]
        ])
      })
    })

    expect(screen.getByTestId('gate').textContent).toBe('true|')
  })
})
