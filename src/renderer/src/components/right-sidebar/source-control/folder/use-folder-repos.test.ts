// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FolderNestedRepoScanResult } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import { ORCA_WORKTREE_FILE_CHANGE_EVENT } from '@/runtime/files/watching/worktree-file-change-event'
import { getFolderReposSettings } from '@/runtime/source-control/folder-repos/folder-repos-client'
import type * as FolderReposCache from './folder-repos-cache'
import { loadFolderRepos, peekFolderRepos } from './folder-repos-cache'
import { useFolderReposScan } from './use-folder-repos'

vi.mock('@/components/editor/external-changes/watching/source-control-watch-consumers', () => ({
  useSourceControlWatchConsumer: () => {}
}))
vi.mock('./folder-repos-cache', async (importOriginal) => {
  const actual = await importOriginal<typeof FolderReposCache>()
  return {
    ...actual,
    loadFolderRepos: vi.fn(),
    peekFolderRepos: vi.fn(() => undefined)
  }
})
const scanControlMock = {
  progress: null,
  startPreflight: () => new AbortController().signal,
  begin: () => {},
  end: () => {},
  cancel: () => {}
}
vi.mock('./use-folder-repos-scan-progress', () => ({
  useFolderReposScanProgress: () => scanControlMock
}))
vi.mock('@/runtime/source-control/folder-repos/folder-repos-client', () => ({
  getFolderReposSettings: vi.fn()
}))
const transportState = { disconnected: false, transportReady: true }
vi.mock('./use-folder-repo-actions', () => ({
  useFolderReposDisconnected: () => transportState.disconnected,
  useFolderReposTransportReady: () => transportState.transportReady
}))

function scanResult(
  overrides: Partial<FolderNestedRepoScanResult> = {}
): FolderNestedRepoScanResult {
  return {
    folderPath: '/folder',
    repos: [],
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
    truncated: false,
    ...overrides
  }
}

beforeEach(() => {
  vi.mocked(getFolderReposSettings).mockResolvedValue({ fingerprint: 'fp-1', error: false })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.useRealTimers()
  transportState.disconnected = false
  transportState.transportReady = true
})

function useSameFolder() {
  return useFolderReposScan({
    enabled: true,
    includeRootRepo: true,
    rootKey: 'local\0/folder\0root',
    folderWorktree: 'folder:root',
    folderPath: '/folder',
    target: { kind: 'local' }
  })
}

function editScopedSettings(): void {
  window.dispatchEvent(
    new CustomEvent(ORCA_WORKTREE_FILE_CHANGE_EVENT, {
      detail: {
        payload: {
          worktreePath: '/folder',
          events: [{ kind: 'update', absolutePath: '/folder/packages/.vscode/settings.json' }]
        }
      }
    })
  )
}

it.each(['stopped', 'timedOut'] as const)(
  'keeps a cold %s scan from restarting until settings change',
  async (outcome) => {
    vi.useFakeTimers()
    vi.mocked(getFolderReposSettings).mockResolvedValue({
      fingerprint: 'unscanned:before',
      error: false
    })
    const completed = scanResult({ settingsFingerprint: 'complete:after' })
    vi.mocked(loadFolderRepos)
      .mockImplementationOnce(async (args) => {
        if (outcome === 'stopped') {
          args.onRootChecked?.(true, { fingerprint: 'unscanned:before' })
        }
        return {
          result: scanResult({ [outcome]: true, settingsFingerprint: 'partial:before' }),
          scanId: null
        }
      })
      .mockResolvedValue({ result: completed, scanId: null })
    const { result } = renderHook(useSameFolder)
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(result.current.result?.[outcome]).toBe(true)
    expect(result.current.settingsVerified).toBe(false)
    expect(loadFolderRepos).toHaveBeenCalledTimes(1)

    vi.mocked(getFolderReposSettings).mockResolvedValue({
      fingerprint: 'unscanned:after',
      error: false
    })
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(result.current.result).toBe(completed)
    expect(result.current.settingsVerified).toBe(true)
  }
)

it('still retries after an ordinary cold-scan error', async () => {
  vi.useFakeTimers()
  vi.mocked(getFolderReposSettings).mockResolvedValue({
    fingerprint: 'unscanned:before',
    error: false
  })
  vi.mocked(loadFolderRepos)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ result: scanResult(), scanId: null })
  const { result } = renderHook(useSameFolder)
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(result.current.error).toBe('offline')
  await act(() => vi.advanceTimersByTimeAsync(5_000))
  expect(result.current.settingsVerified).toBe(true)
})

it('shows cached rows before root verification and clears them when the host reports another root', async () => {
  const cached = scanResult({
    repos: [{ relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' }]
  })
  vi.mocked(peekFolderRepos).mockReturnValue({ result: cached, fetchedAt: 0 })
  let onRootChecked:
    | ((sameRoot: boolean, settings: { fingerprint: string; folderPath?: string }) => void)
    | undefined
  const pending = Promise.withResolvers<{
    result: FolderNestedRepoScanResult
    scanId: string | null
  }>()
  vi.mocked(loadFolderRepos).mockImplementationOnce((args) => {
    onRootChecked = args.onRootChecked
    return pending.promise
  })
  const { result } = renderHook(useSameFolder)
  expect(result.current.result).toBe(cached)
  expect(result.current.rootVerified).toBe(false)

  await act(async () => {
    onRootChecked?.(true, { fingerprint: 'fp-1', folderPath: '/folder' })
    await Promise.resolve()
  })
  expect(result.current.rootVerified).toBe(true)
  expect(result.current.result).toBe(cached)

  await act(async () => {
    pending.resolve({ result: cached, scanId: null })
    await Promise.resolve()
  })

  const moved = Promise.withResolvers<{
    result: FolderNestedRepoScanResult
    scanId: string | null
  }>()
  vi.mocked(peekFolderRepos).mockReturnValue({ result: cached, fetchedAt: 0 })
  vi.mocked(loadFolderRepos).mockImplementationOnce((args) => {
    onRootChecked = args.onRootChecked
    return moved.promise
  })
  const movedHook = renderHook(useSameFolder)
  expect(movedHook.result.current.rootVerified).toBe(false)
  await act(async () => {
    onRootChecked?.(false, { fingerprint: 'fp-1', folderPath: '/other' })
    await Promise.resolve()
  })
  expect(movedHook.result.current.result).toBeNull()
  await act(async () => {
    moved.resolve({ result: scanResult(), scanId: null })
    await Promise.resolve()
  })
})

it('keeps the cached list visible when a background host scan fails', async () => {
  const cached = scanResult({
    repos: [{ relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' }]
  })
  vi.mocked(peekFolderRepos).mockReturnValue({ result: cached, fetchedAt: 0 })
  vi.mocked(loadFolderRepos).mockRejectedValueOnce(new Error('host offline'))
  const { result } = renderHook(useSameFolder)
  expect(result.current.result).toBe(cached)
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  expect(result.current.error).toBe('host offline')
  expect(result.current.result).toBe(cached)
})

it('keeps the cached list visible and marks it stopped when a background scan stops partway', async () => {
  const cached = scanResult({
    repos: [{ relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' }]
  })
  vi.mocked(peekFolderRepos).mockReturnValue({ result: cached, fetchedAt: 0 })
  vi.mocked(loadFolderRepos).mockResolvedValueOnce({
    result: scanResult({ repos: [], stopped: true }),
    scanId: null
  })
  const { result } = renderHook(useSameFolder)
  expect(result.current.result).toBe(cached)
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  expect(result.current.result).toMatchObject({
    stopped: true,
    repos: [{ relativePath: 'app' }]
  })
})

it('does not force a layout scan for an edit that leaves the settings fingerprint unchanged', async () => {
  vi.useFakeTimers()
  vi.mocked(getFolderReposSettings).mockResolvedValue({ fingerprint: 'fp-1', error: false })
  vi.mocked(loadFolderRepos).mockResolvedValue({ result: scanResult(), scanId: null })
  renderHook(useSameFolder)
  await act(() => vi.advanceTimersByTimeAsync(0))
  editScopedSettings()
  await act(() => vi.advanceTimersByTimeAsync(5_000))
  expect(loadFolderRepos).toHaveBeenCalledTimes(1)

  vi.mocked(getFolderReposSettings).mockResolvedValue({ fingerprint: 'fp-2', error: false })
  editScopedSettings()
  await act(() => vi.advanceTimersByTimeAsync(5_000))
  expect(loadFolderRepos).toHaveBeenCalledTimes(2)
  expect(vi.mocked(loadFolderRepos).mock.lastCall?.[0].force).toBe(false)
})

it('rescans a scoped watcher edit that a root-only fingerprint cannot observe', async () => {
  vi.useFakeTimers()
  vi.mocked(getFolderReposSettings).mockResolvedValue({
    fingerprint: 'unscanned:root',
    error: false
  })
  vi.mocked(loadFolderRepos)
    .mockResolvedValueOnce({
      result: scanResult({ stopped: true, settingsFingerprint: 'partial:root' }),
      scanId: null
    })
    .mockResolvedValueOnce({ result: scanResult(), scanId: null })
  const { result } = renderHook(useSameFolder)
  await act(() => vi.advanceTimersByTimeAsync(5_000))
  expect(result.current.stopped).toBe(true)
  editScopedSettings()
  await act(() => vi.advanceTimersByTimeAsync(5_000))
  expect(result.current.settingsVerified).toBe(true)
})

it('consumes manual rescan without bumping rescanVersion on stopped partial scans, and bumps on complete scans', async () => {
  vi.mocked(loadFolderRepos).mockResolvedValue({
    result: scanResult(),
    scanId: null
  })
  const target = { kind: 'local' as const }
  const { result } = renderHook(() =>
    useFolderReposScan({
      enabled: true,
      includeRootRepo: true,
      rootKey: 'local\0/folder\0root',
      folderWorktree: 'folder:root',
      folderPath: '/folder',
      target
    })
  )
  await act(async () => {
    await Promise.resolve()
  })
  expect(result.current.rescanVersion).toBe(0)

  // Stopped rescan produces a partial result: must not bump rescanVersion.
  vi.mocked(loadFolderRepos).mockResolvedValueOnce({
    result: scanResult({ stopped: true }),
    scanId: null
  })
  await act(async () => {
    result.current.rescan()
    await Promise.resolve()
  })
  expect(result.current.stopped).toBe(true)
  expect(result.current.rescanVersion).toBe(0)

  // Complete rescan bumps rescanVersion once.
  vi.mocked(loadFolderRepos).mockResolvedValueOnce({
    result: scanResult({ stopped: false }),
    scanId: null
  })
  await act(async () => {
    result.current.rescan()
    await Promise.resolve()
  })
  expect(result.current.stopped).toBe(false)
  expect(result.current.rescanVersion).toBe(1)
})

it('does not re-run the scan when rerendered with a structurally equal target object', async () => {
  vi.mocked(loadFolderRepos).mockResolvedValue({
    result: scanResult(),
    scanId: null
  })
  const { rerender } = renderHook(
    ({ target }: { target: { kind: 'local' } | { kind: 'environment'; environmentId: string } }) =>
      useFolderReposScan({
        enabled: true,
        includeRootRepo: true,
        rootKey: 'runtime:env-1\0/folder\0root',
        folderWorktree: 'folder:root',
        folderPath: '/folder',
        target
      }),
    { initialProps: { target: { kind: 'environment' as const, environmentId: 'env-1' } } }
  )
  await act(async () => {
    await Promise.resolve()
  })
  expect(loadFolderRepos).toHaveBeenCalledTimes(1)

  rerender({ target: { kind: 'environment', environmentId: 'env-1' } })
  await act(async () => {
    await Promise.resolve()
  })
  expect(loadFolderRepos).toHaveBeenCalledTimes(1)
})

it('does not flash scanning during a cached fresh-check until a real scan starts', async () => {
  const cached = scanResult({
    repos: [{ relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' }]
  })
  vi.mocked(peekFolderRepos).mockReturnValue({ result: cached, fetchedAt: 0 })
  const freshCheck = Promise.withResolvers<{
    result: FolderNestedRepoScanResult
    scanId: string | null
  }>()
  vi.mocked(loadFolderRepos).mockReturnValueOnce(freshCheck.promise)

  const { result } = renderHook(() =>
    useFolderReposScan({
      enabled: true,
      includeRootRepo: true,
      rootKey: 'local\0/folder\0root',
      folderWorktree: 'folder:root',
      folderPath: '/folder',
      target: { kind: 'local' }
    })
  )
  expect(result.current.scanning).toBe(false)
  expect(result.current.loading).toBe(false)

  await act(async () => {
    freshCheck.resolve({ result: cached, scanId: null })
    await Promise.resolve()
  })
  expect(result.current.scanning).toBe(false)

  // Once a real scan starts (onScanId fires), scanning becomes true until it completes.
  let notifyScanId: ((scanId: string) => void) | undefined
  const backgroundScan = Promise.withResolvers<{
    result: FolderNestedRepoScanResult
    scanId: string | null
  }>()
  vi.mocked(loadFolderRepos).mockImplementationOnce((args) => {
    notifyScanId = args.onScanId
    return backgroundScan.promise
  })
  const { result: second } = renderHook(() =>
    useFolderReposScan({
      enabled: true,
      includeRootRepo: true,
      rootKey: 'local\0/folder\0root',
      folderWorktree: 'folder:root',
      folderPath: '/folder',
      target: { kind: 'local' }
    })
  )
  expect(second.current.scanning).toBe(false)
  act(() => {
    notifyScanId?.('scan-1')
  })
  expect(second.current.scanning).toBe(true)
  await act(async () => {
    backgroundScan.resolve({ result: cached, scanId: 'scan-1' })
    await Promise.resolve()
  })
  expect(second.current.scanning).toBe(false)
})

it('preserves cached repos across pairing disconnect and transitional reconnect states, then runs one forced rescan once ready', async () => {
  const cached = scanResult({
    repos: [{ relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' }]
  })
  const refreshed = scanResult({
    repos: [
      { relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' },
      { relativePath: 'packages/web', displayName: 'web', depth: 2, branch: 'feat/sync' }
    ]
  })
  vi.mocked(peekFolderRepos).mockReturnValue({ result: cached, fetchedAt: 0 })

  const initialScan = Promise.withResolvers<{
    result: FolderNestedRepoScanResult
    scanId: string | null
  }>()
  const reconnectScan = Promise.withResolvers<{
    result: FolderNestedRepoScanResult
    scanId: string | null
  }>()
  vi.mocked(loadFolderRepos)
    .mockReturnValueOnce(initialScan.promise)
    .mockReturnValueOnce(reconnectScan.promise)

  const target = { kind: 'environment' as const, environmentId: 'env-paired' }
  const { result, rerender } = renderHook(() =>
    useFolderReposScan({
      enabled: true,
      includeRootRepo: true,
      rootKey: 'runtime:env-paired\0/folder\0root',
      folderWorktree: 'folder:root',
      folderPath: '/folder',
      target
    })
  )

  expect(result.current.result).toBe(cached)
  expect(loadFolderRepos).toHaveBeenCalledTimes(1)
  expect(vi.mocked(loadFolderRepos).mock.calls[0]?.[0].force).toBe(false)

  // Pairing disconnects while the scan is in flight, then the in-flight scan rejects.
  transportState.disconnected = true
  transportState.transportReady = false
  rerender()
  await act(async () => {
    initialScan.reject(new Error('pairing disconnected'))
    await Promise.resolve()
  })
  expect(result.current.result).toBe(cached)
  expect(loadFolderRepos).toHaveBeenCalledTimes(1)

  // Multiple transitional reconnect updates before transport becomes ready must keep cache and not scan yet.
  rerender()
  transportState.disconnected = false
  transportState.transportReady = false
  rerender()
  rerender()
  expect(result.current.result).toBe(cached)
  expect(loadFolderRepos).toHaveBeenCalledTimes(1)

  // Once transport reaches ready, trigger exactly one forced scan even across subsequent ready re-renders.
  transportState.disconnected = false
  transportState.transportReady = true
  rerender()
  rerender()
  expect(result.current.result).toBe(cached)
  expect(loadFolderRepos).toHaveBeenCalledTimes(2)
  expect(vi.mocked(loadFolderRepos).mock.calls[1]?.[0].force).toBe(true)

  await act(async () => {
    reconnectScan.resolve({ result: refreshed, scanId: 'scan-reconnect' })
    await Promise.resolve()
  })
  expect(result.current.result).toBe(refreshed)
  expect(result.current.error).toBeNull()
  expect(loadFolderRepos).toHaveBeenCalledTimes(2)
})

it('marks a scan that fails before initial transport readiness for a single forced rescan once ready', async () => {
  const cached = scanResult({
    repos: [{ relativePath: 'svc', displayName: 'svc', depth: 1, branch: 'main' }]
  })
  const refreshed = scanResult({
    repos: [{ relativePath: 'svc', displayName: 'svc', depth: 1, branch: 'dev' }]
  })
  vi.mocked(peekFolderRepos).mockReturnValue({ result: cached, fetchedAt: 0 })
  transportState.disconnected = false
  transportState.transportReady = false

  const initialScan = Promise.withResolvers<{
    result: FolderNestedRepoScanResult
    scanId: string | null
  }>()
  vi.mocked(loadFolderRepos)
    .mockReturnValueOnce(initialScan.promise)
    .mockResolvedValueOnce({ result: refreshed, scanId: 'scan-ready' })

  const target = { kind: 'environment' as const, environmentId: 'env-handshake' }
  const { result, rerender } = renderHook(() =>
    useFolderReposScan({
      enabled: true,
      includeRootRepo: true,
      rootKey: 'runtime:env-handshake\0/folder\0root',
      folderWorktree: 'folder:root',
      folderPath: '/folder',
      target
    })
  )

  await act(async () => {
    initialScan.reject(new Error('not ready yet'))
    await Promise.resolve()
  })
  expect(result.current.result).toBe(cached)
  expect(loadFolderRepos).toHaveBeenCalledTimes(1)

  // Still connecting: must not rescan or clear cached repos.
  rerender()
  expect(result.current.result).toBe(cached)
  expect(loadFolderRepos).toHaveBeenCalledTimes(1)

  // Transport becomes ready: runs one forced rescan.
  transportState.transportReady = true
  await act(async () => {
    rerender()
    await Promise.resolve()
  })
  rerender()
  expect(loadFolderRepos).toHaveBeenCalledTimes(2)
  expect(vi.mocked(loadFolderRepos).mock.calls[1]?.[0].force).toBe(true)
  expect(result.current.result).toBe(refreshed)
})

it('triggers one forced rescan after disconnect and transitional reconnect even without an in-flight scan failure', async () => {
  const cached = scanResult({
    repos: [{ relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' }]
  })
  const refreshed = scanResult({
    repos: [
      { relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' },
      { relativePath: 'packages/api', displayName: 'api', depth: 2, branch: 'feat/reconnect' }
    ]
  })
  vi.mocked(peekFolderRepos).mockReturnValue({ result: cached, fetchedAt: 0 })

  const reconnectScan = Promise.withResolvers<{
    result: FolderNestedRepoScanResult
    scanId: string | null
  }>()
  vi.mocked(loadFolderRepos)
    .mockResolvedValueOnce({ result: cached, scanId: null })
    .mockReturnValueOnce(reconnectScan.promise)

  const target = { kind: 'environment' as const, environmentId: 'env-disconnect-only' }
  const { result, rerender } = renderHook(() =>
    useFolderReposScan({
      enabled: true,
      includeRootRepo: true,
      rootKey: 'runtime:env-disconnect-only\0/folder\0root',
      folderWorktree: 'folder:root',
      folderPath: '/folder',
      target
    })
  )

  await act(async () => {
    await Promise.resolve()
  })
  expect(result.current.result).toBe(cached)
  expect(result.current.error).toBeNull()
  expect(loadFolderRepos).toHaveBeenCalledTimes(1)
  expect(vi.mocked(loadFolderRepos).mock.calls[0]?.[0].force).toBe(false)

  // Disconnect occurs while idle (no in-flight scan failure): keep cached repos and mark reconnect pending.
  transportState.disconnected = true
  transportState.transportReady = false
  rerender()
  expect(result.current.result).toBe(cached)
  expect(loadFolderRepos).toHaveBeenCalledTimes(1)

  // Transitional reconnect states must preserve cached repos and not scan before transportReady.
  transportState.disconnected = false
  transportState.transportReady = false
  rerender()
  rerender()
  expect(result.current.result).toBe(cached)
  expect(loadFolderRepos).toHaveBeenCalledTimes(1)

  // Reaching ready runs exactly one forced scan even across repeated ready re-renders.
  transportState.disconnected = false
  transportState.transportReady = true
  rerender()
  rerender()
  expect(result.current.result).toBe(cached)
  expect(loadFolderRepos).toHaveBeenCalledTimes(2)
  expect(vi.mocked(loadFolderRepos).mock.calls[1]?.[0].force).toBe(true)

  await act(async () => {
    reconnectScan.resolve({ result: refreshed, scanId: 'scan-after-disconnect' })
    await Promise.resolve()
  })
  expect(result.current.result).toBe(refreshed)
  expect(result.current.error).toBeNull()
  expect(loadFolderRepos).toHaveBeenCalledTimes(2)
})
