// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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

function watch(overrides?: { knownRepoPaths?: readonly string[]; runningToken?: number | null }) {
  const scan = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const watchRescanPending = { current: false }
  const args = {
    enabled: true,
    rootKey: root,
    folderWorktree: 'folder:root',
    folderPath: root,
    runtimeEnvironmentId: null,
    knownRepoPaths: {
      current: overrides?.knownRepoPaths ?? [knownRepo]
    },
    runningToken: { current: overrides?.runningToken ?? null },
    watchRescanPending,
    watchMissedWhileHidden: { current: false },
    runRef: { current: scan },
    staleRoots: new Set<string>()
  }
  const localTarget = () => ({ kind: 'local' as const })
  const { rerender } = renderHook((target) => useFolderReposWatch({ ...args, target }), {
    initialProps: localTarget()
  })
  return { scan, watchRescanPending, rebuild: () => rerender(localTarget()) }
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

it('ignores file deletes and known-repo interior deletes during a scan, but queues rescan for outer directory deletes or move-outs', async () => {
  const { scan, watchRescanPending } = watch({ knownRepoPaths: [knownRepo], runningToken: 1 })
  emit(
    { path: 'existing/tmp.txt', kind: 'delete' },
    { path: 'existing/dist', kind: 'delete', isDirectory: true },
    { path: 'scratch/temp.log', kind: 'delete', isDirectory: false }
  )
  await act(() => vi.runAllTimersAsync())
  expect(watchRescanPending.current).toBe(false)
  expect(scan).not.toHaveBeenCalled()

  // A newly discovered repo outside knownRepoPaths deleted mid-scan must queue a follow-up rescan.
  emit({ path: 'new-repo', kind: 'delete' })
  expect(watchRescanPending.current).toBe(true)

  // Moving an outer directory out of the root during a scan also queues a follow-up rescan.
  watchRescanPending.current = false
  emit({
    oldPath: 'new-group',
    absolutePath: '/outside/new-group',
    kind: 'rename',
    isDirectory: true
  })
  expect(watchRescanPending.current).toBe(true)
})
