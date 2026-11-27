// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { cancelFolderReposScan } from '@/runtime/source-control/folder-repos/folder-repos-client'
import { useFolderReposScanProgress } from './use-folder-repos-scan-progress'

vi.mock('@/runtime/source-control/folder-repos/folder-repos-client', () => ({
  cancelFolderReposScan: vi.fn(),
  getFolderReposScanProgress: async () => ({ active: false, reposFound: 0 })
}))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('stops the pending settings request without stopping the next preflight', () => {
  const target: RuntimeClientTarget = { kind: 'local' }
  const { result } = renderHook(() =>
    useFolderReposScanProgress({ target, folderWorktree: 'folder:root' })
  )
  const signals: AbortSignal[] = []
  act(() => {
    signals.push(result.current.startPreflight())
    result.current.cancel()
    expect(signals[0]?.aborted).toBe(true)
    signals.push(result.current.startPreflight())
  })
  expect(signals[1]?.aborted).toBe(false)
})

it('does not send a delayed Stop retry to the next scan', async () => {
  vi.useFakeTimers()
  const target: RuntimeClientTarget = { kind: 'local' }
  const firstResponse = Promise.withResolvers<{ cancelled: boolean }>()
  const cancel = vi.mocked(cancelFolderReposScan)
  cancel.mockReturnValueOnce(firstResponse.promise).mockResolvedValue({ cancelled: true })
  const { result } = renderHook(() =>
    useFolderReposScanProgress({ target, folderWorktree: 'folder:root' })
  )

  act(() => {
    result.current.begin('first-scan')
    result.current.cancel()
    result.current.begin('second-scan')
  })
  await act(async () => {
    firstResponse.resolve({ cancelled: false })
    await vi.advanceTimersByTimeAsync(1_000)
  })
  expect(cancel.mock.calls).toEqual([[target, 'folder:root', 'first-scan']])

  act(() => {
    result.current.cancel()
  })
  expect(cancel).toHaveBeenLastCalledWith(target, 'folder:root', 'second-scan')
})
