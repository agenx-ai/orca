// @vitest-environment happy-dom
import React, { useMemo } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { FolderNestedRepoScanResult } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import { getFolderReposSettings } from '@/runtime/source-control/folder-repos/folder-repos-client'
import { getRuntimeGitRefs } from '@/runtime/source-control/git/runtime-git-status-client'
import { listRuntimeGitStashes } from '@/runtime/source-control/git/runtime-git-stash-client'
import {
  fetchRuntimeGitRemote,
  listRuntimeGitRemotes
} from '@/runtime/source-control/git/runtime-git-remote-client'
import { fetchRuntimeGit } from '@/runtime/source-control/git/runtime-git-sync-client'
import { resolveWorktreeGitCopy } from '@/lib/workspace/ownership/worktree-git-copy'
import type * as FolderReposCache from '../../folder/folder-repos-cache'
import { loadFolderRepos, peekFolderRepos } from '../../folder/folder-repos-cache'
import { useFolderReposScan } from '../../folder/use-folder-repos'
import { refreshGitStatusForWorktree } from '../../sync/git-status-refresh'
import { useRepositoriesPaneSpec } from '../repositories/repositories-pane-spec'
import type { ScmRepo } from './scm-repo-types'
import { useScmStatusRefresh } from './use-scm-status-refresh'

const scanControl = {
  progress: null,
  startPreflight: () => new AbortController().signal,
  begin: () => {},
  end: () => {},
  cancel: () => {}
}

vi.mock('@/components/editor/external-changes/watching/source-control-watch-consumers', () => ({
  useSourceControlWatchConsumer: () => {}
}))
vi.mock('../../folder/folder-repos-cache', async (importOriginal) => {
  const actual = await importOriginal<typeof FolderReposCache>()
  return {
    ...actual,
    loadFolderRepos: vi.fn(),
    peekFolderRepos: vi.fn(() => undefined)
  }
})
vi.mock('../../folder/use-folder-repos-scan-progress', () => ({
  useFolderReposScanProgress: () => scanControl
}))
vi.mock('../../folder/use-folder-repo-actions', () => ({
  useFolderReposDisconnected: () => false,
  useFolderReposTransportReady: () => true
}))
vi.mock('@/runtime/source-control/folder-repos/folder-repos-client', () => ({
  getFolderReposSettings: vi.fn()
}))
vi.mock('@/lib/workspace/ownership/worktree-git-copy', () => ({
  resolveWorktreeGitCopy: vi.fn()
}))
vi.mock('@/attention/orca-window-foreground-focus', () => ({
  isOrcaWindowForegroundFocused: () => true
}))
vi.mock('@/runtime/source-control/git/runtime-git-remote-client', () => ({
  fetchRuntimeGitRemote: vi.fn(),
  listRuntimeGitRemotes: vi.fn()
}))
vi.mock('@/runtime/source-control/git/runtime-git-sync-client', () => ({
  fetchRuntimeGit: vi.fn()
}))
vi.mock('@/runtime/hosts/connections/runtime-host-contact-regained', () => ({
  subscribeRuntimeHostContactRegained: () => () => {}
}))
vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitRefs: vi.fn()
}))
vi.mock('@/runtime/source-control/git/runtime-git-stash-client', () => ({
  listRuntimeGitStashes: vi.fn()
}))
vi.mock('../../sync/git-status-refresh', () => ({
  refreshGitStatusForWorktree: vi.fn()
}))
vi.mock('./scm-owner-status-observers', () => ({
  scmOwnerRefresher: () => null
}))

function scanResult(repos: FolderNestedRepoScanResult['repos']): FolderNestedRepoScanResult {
  return {
    folderPath: '/folder',
    repos,
    durationMs: 1,
    maxDepth: 5,
    maxRepos: 100,
    settingsFingerprint: 'fp-1',
    settingsError: false,
    autorefresh: true,
    autofetch: false,
    autofetchPeriod: 180,
    stopped: false,
    timedOut: false,
    truncated: false
  }
}

function nestedRepo(relativePath: string, displayName: string): ScmRepo {
  return {
    key: `local::nested:${relativePath}`,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: `nested:${relativePath}`,
    worktreePath: `/folder/${relativePath}`,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name: displayName,
    pathLabel: relativePath,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: {
      relativePath,
      displayName,
      depth: 1,
      branch: 'main',
      refreshSettings: { autorefresh: true, autofetch: false, autofetchPeriod: 180 }
    },
    initialBranch: 'main'
  }
}

const scannedRepos: FolderNestedRepoScanResult['repos'] = [
  { relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' },
  { relativePath: 'web', displayName: 'web', depth: 1, branch: 'main' }
]

function RescanHarness(): React.JSX.Element {
  const scan = useFolderReposScan({
    enabled: true,
    includeRootRepo: true,
    rootKey: 'local\0/folder\0root',
    folderWorktree: 'folder:root',
    folderPath: '/folder',
    target: { kind: 'local' }
  })
  const repos = useMemo(
    () =>
      (scan.result?.repos ?? []).map((entry) => nestedRepo(entry.relativePath, entry.displayName)),
    [scan.result]
  )
  const scopeKey = 'folder:rescan'
  const settings = { autorefresh: true, autofetch: false, autofetchPeriod: 180 }
  const { refreshRepo } = useScmStatusRefresh({
    scopeKey,
    repos,
    selectedKeys: repos[0] ? [repos[0].key] : [],
    folder: null,
    settings: scan.settingsVerified ? settings : null,
    rescanVersion: scan.rescanVersion
  })
  const model = {
    repos,
    scopeKey,
    folder: null,
    nestedSupport: 'ready' as const,
    rootRepoSupported: true,
    scan,
    disconnected: false,
    refreshSettings: scan.settingsVerified ? settings : null
  }
  const spec = useRepositoriesPaneSpec({ model, refreshRepo })
  return <TooltipProvider>{spec.actions}</TooltipProvider>
}

const statusCalls: { worktreeId: string; tier: string }[] = []

beforeEach(() => {
  vi.useFakeTimers()
  statusCalls.length = 0
  vi.mocked(getFolderReposSettings).mockResolvedValue({ fingerprint: 'fp-1', error: false })
  vi.mocked(peekFolderRepos).mockReturnValue(undefined)
  vi.mocked(loadFolderRepos).mockResolvedValue({
    result: scanResult(scannedRepos),
    scanId: null
  })
  vi.mocked(resolveWorktreeGitCopy).mockImplementation((_state, worktreeId, hostId) => ({
    worktreeId,
    hostId: hostId ?? 'local',
    connectionId: undefined,
    transport: { kind: 'local' }
  }))
  vi.mocked(getRuntimeGitRefs).mockResolvedValue([])
  vi.mocked(listRuntimeGitStashes).mockResolvedValue([])
  vi.mocked(listRuntimeGitRemotes).mockResolvedValue([])
  vi.mocked(fetchRuntimeGitRemote).mockResolvedValue()
  vi.mocked(fetchRuntimeGit).mockResolvedValue()
  vi.mocked(refreshGitStatusForWorktree).mockImplementation(async (args) => {
    statusCalls.push({
      worktreeId: args.worktreeId,
      tier: args.request?.admissionTier ?? ''
    })
  })
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    rightSidebarOpen: true,
    rightSidebarEffectiveTab: 'source-control',
    sshConnectionStates: new Map(),
    sshStateByEnvironment: new Map(),
    runtimeStatusByEnvironmentId: new Map(),
    gitStatusByWorktree: {},
    gitStatusHeadByWorktree: {},
    gitStatusBranchByWorktree: {},
    gitStatusHugeByWorktree: {},
    remoteStatusesByWorktree: {}
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.resetAllMocks()
})

describe('manual Rescan discovery refreshes every repository status', () => {
  it('clicks the real Rescan button and reads both selected and unselected repositories when the scan finishes', async () => {
    render(<RescanHarness />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => vi.advanceTimersByTimeAsync(0))

    expect(loadFolderRepos).toHaveBeenCalledTimes(1)
    expect(statusCalls.map((call) => call.worktreeId).sort()).toEqual(['nested:app', 'nested:web'])
    expect(statusCalls.find((call) => call.worktreeId === 'nested:app')?.tier).toBe('status')
    expect(statusCalls.find((call) => call.worktreeId === 'nested:web')?.tier).toBe('background')
    statusCalls.length = 0

    const pendingScan = Promise.withResolvers<{
      result: FolderNestedRepoScanResult
      scanId: string | null
    }>()
    vi.mocked(loadFolderRepos).mockImplementationOnce(async (args) => {
      args.onScanId?.('scan-rescan')
      return pendingScan.promise
    })
    const button = screen.getByTestId('scm-repos-rescan')
    fireEvent.click(button)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(loadFolderRepos).toHaveBeenCalledTimes(2)
    expect(loadFolderRepos).toHaveBeenLastCalledWith(expect.objectContaining({ force: true }))
    expect(screen.getByTestId('scm-repos-rescan').getAttribute('aria-disabled')).toBe('true')
    expect(statusCalls).toEqual([])

    await act(async () => {
      pendingScan.resolve({ result: scanResult(scannedRepos), scanId: 'scan-rescan' })
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(0)
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(screen.getByTestId('scm-repos-rescan').getAttribute('aria-disabled')).toBeNull()
    expect(statusCalls.map((call) => [call.worktreeId, call.tier]).sort()).toEqual([
      ['nested:app', 'interactive'],
      ['nested:web', 'interactive']
    ])
  })
})
