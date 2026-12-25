// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FolderNestedRepoScanResult } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import type { FsChangeEvent } from '../../../../../../shared/file-watch/filesystem-change-event'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { ORCA_WORKTREE_FILE_CHANGE_EVENT } from '@/runtime/files/watching/worktree-file-change-event'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { useFolderReposWatch } from './use-folder-repos-watch'

vi.mock('@/runtime/files/reads/runtime-directory-read', () => ({
  readRuntimeDirectory: vi.fn()
}))

const root = '/folder'
const knownRepo = 'existing'

function emit(
  ...events: (Omit<FsChangeEvent, 'absolutePath' | 'oldAbsolutePath'> & {
    path?: string
    absolutePath?: string
    oldPath?: string
  })[]
): void {
  window.dispatchEvent(
    new CustomEvent(ORCA_WORKTREE_FILE_CHANGE_EVENT, {
      detail: {
        runtimeEnvironmentId: null,
        payload: {
          worktreePath: root,
          events: events.map(({ path, absolutePath, oldPath, ...event }) => ({
            ...event,
            absolutePath: absolutePath ?? `${root}/${path ?? ''}`,
            ...(oldPath === undefined ? {} : { oldAbsolutePath: `${root}/${oldPath}` })
          }))
        }
      }
    })
  )
}

function settledResult(repoPaths: readonly string[]): FolderNestedRepoScanResult {
  return {
    folderPath: root,
    repos: repoPaths.map((relativePath) => ({
      relativePath,
      displayName: relativePath,
      depth: relativePath === '.' ? 0 : relativePath.split('/').length,
      branch: 'main'
    })),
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

function watch(overrides?: { knownRepoPaths?: readonly string[]; runningToken?: number | null }) {
  const scan = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const runningToken = { current: overrides?.runningToken ?? null }
  const args = {
    enabled: true,
    rootKey: root,
    folderWorktree: 'folder:root',
    folderPath: root,
    runtimeEnvironmentId: null,
    knownRepoPaths: {
      current: overrides?.knownRepoPaths ?? [knownRepo]
    },
    runningToken,
    runRef: { current: scan },
    scopedSettingsChangeVersion: { current: 0 },
    staleRoots: new Set<string>()
  }
  const localTarget = () => ({ kind: 'local' as const })
  const { result, rerender } = renderHook((target) => useFolderReposWatch({ ...args, target }), {
    initialProps: localTarget()
  })
  return {
    scan,
    runningToken,
    scopedSettingsChangeVersion: args.scopedSettingsChangeVersion,
    control: result.current,
    rebuild: () => rerender(localTarget())
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  vi.mocked(readRuntimeDirectory).mockReset()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('keeps the repo list during ordinary file changes and leaf directory arrivals', async () => {
  vi.mocked(readRuntimeDirectory).mockResolvedValue([
    { name: 'README.md', isDirectory: false, isSymlink: false }
  ])
  const { scan } = watch()
  emit(
    { path: 'ordinary', kind: 'create', isDirectory: true },
    { path: 'renamed', oldPath: 'before', kind: 'rename', isDirectory: true },
    { path: 'ordinary/README.md', kind: 'create', isDirectory: false },
    { path: 'existing/index.ts', kind: 'update', isDirectory: false },
    { path: 'ordinary/removed.txt', kind: 'delete' }
  )
  await act(() => vi.runAllTimersAsync())
  expect(scan).not.toHaveBeenCalled()
})

it('leaves scoped saves to the settings check but forces a rescan for a mixed layout batch', async () => {
  const { scan, scopedSettingsChangeVersion } = watch({ knownRepoPaths: ['packages/api'] })
  emit({ kind: 'update', path: 'packages/.vscode/settings.json' })
  emit({ kind: 'rename', oldPath: 'packages/api/.vscode', path: 'packages/api/config-backup' })
  await act(() => vi.runAllTimersAsync())
  expect(scopedSettingsChangeVersion.current).toBe(2)
  expect(scan).not.toHaveBeenCalled()

  emit(
    { kind: 'update', path: 'packages/.vscode/settings.json' },
    { kind: 'delete', path: 'packages/api' }
  )
  await act(() => vi.runAllTimersAsync())
  expect(scan.mock.calls).toEqual([[true]])
})

it('rediscovers a repository moved in with only an outer directory event', async () => {
  vi.mocked(readRuntimeDirectory).mockResolvedValue([
    { name: 'nested', isDirectory: true, isSymlink: false }
  ])
  const { scan } = watch()
  emit({ path: 'incoming', kind: 'create', isDirectory: true })
  await act(() => vi.runAllTimersAsync())
  expect(scan).toHaveBeenCalledWith(true)
})

it('retries a slow checkout after its marker arrives in a previously empty directory', async () => {
  vi.mocked(readRuntimeDirectory).mockResolvedValue([])
  let ready = false
  let discovered = false
  const { scan } = watch()
  scan.mockImplementation(async () => {
    discovered = ready
  })
  emit({ path: 'live-repo', kind: 'create', isDirectory: true })
  await act(() => vi.runAllTimersAsync())
  expect(scan).not.toHaveBeenCalled()

  emit({ path: 'live-repo/.git', kind: 'create', isDirectory: true })
  await act(() => vi.advanceTimersToNextTimerAsync())
  expect(scan).toHaveBeenCalledWith(true)
  expect(discovered).toBe(false)
  ready = true // Only pruned .git contents change now; the watcher has nothing more to emit.
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  await act(() => vi.runAllTimersAsync())
  expect(discovered).toBe(false)

  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  await act(() => vi.runAllTimersAsync())
  expect(discovered).toBe(true)
})

it('discovers a new .git file even if batching leaves only an update event', async () => {
  const { scan } = watch()
  emit({ path: 'existing/.git', kind: 'update', isDirectory: false })
  await act(() => vi.runAllTimersAsync())
  expect(scan).not.toHaveBeenCalled()

  emit({ path: 'linked-checkout/.git', kind: 'update', isDirectory: false })
  await act(() => vi.runAllTimersAsync())
  expect(scan).toHaveBeenCalledWith(true)
})

it('rescans when a known checkout is removed with no directory metadata', async () => {
  const { scan } = watch()
  emit({ path: knownRepo, kind: 'delete' })
  await act(() => vi.runAllTimersAsync())
  expect(scan).toHaveBeenCalledWith(true)
})

it('rescans when a probe cannot read the directory', async () => {
  vi.mocked(readRuntimeDirectory).mockRejectedValue(
    new Error("EACCES: permission denied, scandir '/folder/ENOENT: no such file or directory'")
  )
  const { scan } = watch()
  emit({ path: 'unreadable', kind: 'create', isDirectory: true })
  await act(() => vi.runAllTimersAsync())
  expect(scan).toHaveBeenCalledWith(true)
})

const missingDirectoryMessage = "ENOENT: no such file or directory, scandir '/folder/vanished'"

it.each([
  ['Node errno', Object.assign(new Error('Directory disappeared'), { code: 'ENOENT' })],
  [
    'desktop IPC',
    new Error(`Error invoking remote method 'fs:readDir': Error: ${missingDirectoryMessage}`)
  ],
  [
    'paired runtime',
    new RuntimeRpcCallError({
      id: 'request',
      ok: false,
      error: { code: 'runtime_error', message: missingDirectoryMessage }
    })
  ]
])('does not rescan a vanished directory reported through %s', async (_transport, error) => {
  vi.mocked(readRuntimeDirectory).mockRejectedValue(error)
  const { scan } = watch()
  emit({ path: 'vanished', kind: 'create', isDirectory: true })
  await act(() => vi.runAllTimersAsync())
  expect(scan).not.toHaveBeenCalled()
})

it('probes four new leaf directories with a single non-following read each and does not rescan when empty', async () => {
  vi.mocked(readRuntimeDirectory).mockResolvedValue([
    { name: 'README.md', isDirectory: false, isSymlink: false }
  ])
  const { scan } = watch()
  emit(
    { path: 'one', kind: 'create', isDirectory: true },
    { path: 'two', kind: 'create', isDirectory: true },
    { path: 'three', kind: 'create', isDirectory: true },
    { path: 'four', kind: 'create', isDirectory: true }
  )
  await act(() => vi.runAllTimersAsync())
  expect(scan).not.toHaveBeenCalled()
  expect(readRuntimeDirectory).toHaveBeenCalledTimes(4)
  expect(
    vi
      .mocked(readRuntimeDirectory)
      .mock.calls.map((call) => call[1])
      .sort()
  ).toEqual(['/folder/four', '/folder/one', '/folder/three', '/folder/two'])
  for (const call of vi.mocked(readRuntimeDirectory).mock.calls) {
    expect(call[0]).toMatchObject({ worktreePath: '/folder', worktreeId: 'folder:root' })
    expect(call[2]).toEqual({ followSymlinks: false })
  }
})

it.each([
  ['a .git marker', { name: '.git', isDirectory: false, isSymlink: false }],
  ['a symlink', { name: 'linked', isDirectory: false, isSymlink: true }]
] as const)('forces a rescan when a probed leaf contains %s', async (_label, entry) => {
  vi.mocked(readRuntimeDirectory).mockResolvedValue([entry])
  const { scan } = watch()
  emit({ path: 'incoming', kind: 'create', isDirectory: true })
  await act(() => vi.runAllTimersAsync())
  expect(readRuntimeDirectory).toHaveBeenCalledTimes(1)
  expect(scan).toHaveBeenCalledWith(true)
})

it('rescans directly on five directory arrivals instead of probing them', async () => {
  const { scan } = watch()
  emit(
    { path: 'one', kind: 'create', isDirectory: true },
    { path: 'two', kind: 'create', isDirectory: true },
    { path: 'three', kind: 'create', isDirectory: true },
    { path: 'four', kind: 'create', isDirectory: true },
    { path: 'five', kind: 'create', isDirectory: true }
  )
  await act(() => vi.runAllTimersAsync())
  expect(scan).toHaveBeenCalledWith(true)
  expect(readRuntimeDirectory).not.toHaveBeenCalled()
})

it('ignores a probe superseded by an overflow rescan but still handles later arrivals', async () => {
  const oldProbe = Promise.withResolvers<Awaited<ReturnType<typeof readRuntimeDirectory>>>()
  const newProbe = Promise.withResolvers<Awaited<ReturnType<typeof readRuntimeDirectory>>>()
  const nested = [{ name: 'nested', isDirectory: true, isSymlink: false }]
  vi.mocked(readRuntimeDirectory)
    .mockReturnValueOnce(oldProbe.promise)
    .mockReturnValueOnce(newProbe.promise)
  const { scan } = watch()

  emit({ path: 'before-overflow', kind: 'create', isDirectory: true })
  await act(() => vi.runAllTimersAsync())
  emit({ path: '', kind: 'overflow' })
  await act(() => vi.runAllTimersAsync())
  expect(scan).toHaveBeenCalledWith(true)
  scan.mockClear()

  emit({ path: 'after-overflow', kind: 'create', isDirectory: true })
  await act(() => vi.runAllTimersAsync())
  await act(async () => {
    oldProbe.resolve(nested)
    await vi.runAllTimersAsync()
  })
  expect(scan).not.toHaveBeenCalled()

  await act(async () => {
    newProbe.resolve(nested)
    await vi.runAllTimersAsync()
  })
  expect(scan).toHaveBeenCalledWith(true)
})

it.each([
  ['an overflow', { path: '', kind: 'overflow' }],
  ['a directory arrival', { path: 'incoming', kind: 'create', isDirectory: true }]
] as const)('rescans for %s queued before the hidden watcher is rebuilt', async (_label, event) => {
  const { scan, rebuild } = watch()
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  emit(event)
  rebuild()
  await act(() => vi.runAllTimersAsync())
  expect(scan).not.toHaveBeenCalled()

  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  await act(() => vi.runAllTimersAsync())
  expect(scan).toHaveBeenCalledWith(true)
})

it('does not rescan when ordinary files are continuously deleted under a root repo during a scan', async () => {
  const { scan, control } = watch({ knownRepoPaths: ['.'], runningToken: 1 })
  control.beginScan(['.'])
  // Local delete events omit `isDirectory`.
  emit(
    { path: 'tmp/hot-1.tmp', kind: 'delete' },
    { path: 'dist/chunk.js', kind: 'delete' },
    { path: 'build/cache.json', kind: 'delete' }
  )
  control.settleScan(root, settledResult(['.']))
  await act(async () => {
    await Promise.resolve()
  })
  expect(scan).not.toHaveBeenCalled()
})

it('rescans once on settle when a newly discovered nested repo is deleted or moved out mid-scan under a root repo', async () => {
  const { scan, control } = watch({ knownRepoPaths: ['.', knownRepo], runningToken: 1 })

  // Deleting inside a known nested repo does not trigger a rescan on settle.
  control.beginScan(['.', knownRepo])
  emit(
    { path: 'existing/tmp.txt', kind: 'delete' },
    { path: 'existing/dist', kind: 'delete', isDirectory: true }
  )
  control.settleScan(root, settledResult(['.', knownRepo]))
  await act(async () => {
    await Promise.resolve()
  })
  expect(scan).not.toHaveBeenCalled()

  // Deleting a newly discovered nested repo mid-scan triggers one rescan when that repo appears.
  control.beginScan(['.', knownRepo])
  emit({ path: 'new-repo', kind: 'delete' })
  control.settleScan(root, settledResult(['.', knownRepo, 'new-repo']))
  await act(async () => {
    await Promise.resolve()
  })
  expect(scan).toHaveBeenCalledTimes(1)
  expect(scan).toHaveBeenCalledWith(true)
  scan.mockClear()

  // Settling the follow-up scan without another removal does not loop.
  control.beginScan(['.', knownRepo, 'new-repo'])
  control.settleScan(root, settledResult(['.', knownRepo]))
  await act(async () => {
    await Promise.resolve()
  })
  expect(scan).not.toHaveBeenCalled()

  // Moving out an ancestor of a newly discovered repo mid-scan also triggers one rescan.
  control.beginScan(['.', knownRepo])
  emit({
    oldPath: 'new-group',
    absolutePath: '/outside/new-group',
    kind: 'rename'
  })
  control.settleScan(root, settledResult(['.', knownRepo, 'new-group/sub']))
  await act(async () => {
    await Promise.resolve()
  })
  expect(scan).toHaveBeenCalledTimes(1)
  expect(scan).toHaveBeenCalledWith(true)
})
