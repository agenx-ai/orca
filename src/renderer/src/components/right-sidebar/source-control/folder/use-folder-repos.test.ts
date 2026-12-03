// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { FolderNestedRepoScanResult } from '../../../../../../shared/folder-workspaces/folder-nested-git'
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
vi.mock('./use-folder-repos-settings-recheck', () => ({
  useFolderReposSettingsRecheck: () => {}
}))
const watchControlMock = {
  beginScan: () => {},
  clearKnownAtStart: () => {},
  settleScan: () => {}
}
vi.mock('./use-folder-repos-watch', () => ({
  useFolderReposWatch: () => watchControlMock
}))
vi.mock('./use-folder-repo-actions', () => ({
  useFolderReposDisconnected: () => false,
  useFolderReposTransportReady: () => true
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

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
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
