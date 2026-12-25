// @vitest-environment happy-dom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  listRuntimeFilesMock,
  cancelRuntimeFileListMock,
  searchRuntimeFilePathsMock
} from '../../__mocks__/quick-open-runtime-file-client'

vi.mock('@/runtime/files/search/runtime-file-search-client', () => ({
  listRuntimeFiles: listRuntimeFilesMock,
  cancelRuntimeFileList: cancelRuntimeFileListMock,
  searchRuntimeFilePaths: searchRuntimeFilePathsMock
}))

const supportsCapabilitiesMock = vi.hoisted(() => vi.fn(async () => [false]))
vi.mock('@/runtime/rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentSupportsCapabilities: supportsCapabilitiesMock
}))

import { useQuickOpenFileResults } from './use-quick-open-file-results'
import { clearQuickOpenRendererListingCache } from './quick-open-renderer-listing-cache'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { QUICK_OPEN_LISTING_MAX_RESULTS } from '../../../../../shared/quick-open/quick-open-listing-limits'
import type { Worktree } from '../../../../../shared/worktree/types'
import { useAppStore } from '@/store'

const initialAppState = useAppStore.getInitialState()
const roots: Root[] = []

function makeRemoteWorktree(): Worktree {
  return {
    id: 'wt-remote',
    repoId: 'repo-remote',
    hostId: 'runtime:env-1',
    runtimeOwnerEnvironmentId: 'env-1',
    path: '/srv/remote',
    head: 'abc123',
    branch: 'refs/heads/main',
    isBare: false,
    isMainWorktree: true,
    displayName: 'Remote',
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0
  }
}

function seedRemoteWorktree(): void {
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/tmp'),
      ...initialAppState.settings,
      activeRuntimeEnvironmentId: 'env-1'
    },
    repos: [],
    worktreesByRepo: { 'repo-remote': [makeRemoteWorktree()] }
  })
}

type QuickOpenResults = ReturnType<typeof useQuickOpenFileResults>

function Probe({ query, results }: { query: string; results: QuickOpenResults[] }): null {
  results.push(
    useQuickOpenFileResults({
      visible: true,
      activeWorktreeId: 'wt-remote',
      worktreePath: '/srv/remote',
      query,
      deferredQuery: query,
      isSymbolMode: false,
      isDeferredSymbolMode: false
    })
  )
  return null
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('useQuickOpenFileResults after clearing a query', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clearQuickOpenRendererListingCache()
    localStorage.clear()
    useAppStore.setState(initialAppState, true)
    listRuntimeFilesMock.mockReset()
    cancelRuntimeFileListMock.mockReset()
    searchRuntimeFilePathsMock.mockReset()
    supportsCapabilitiesMock.mockReset().mockResolvedValue([true])
  })

  afterEach(async () => {
    for (const root of roots) {
      await act(async () => {
        root.unmount()
      })
    }
    roots.length = 0
    clearQuickOpenRendererListingCache()
    useAppStore.setState(initialAppState, true)
    vi.useRealTimers()
  })

  it('restores the full listing and the first 50 sorted files when a non-empty query is cleared', async () => {
    seedRemoteWorktree()
    const sortedFiles = Array.from(
      { length: 60 },
      (_, index) => `src/file-${String(index + 1).padStart(3, '0')}.ts`
    )
    const targetPath = 'src/zzz-target.ts'
    const allFiles = [...sortedFiles, targetPath]
    // Return an unsorted inventory so the result ordering comes from ranking, not the host order.
    const reversedFiles = allFiles.toReversed()
    listRuntimeFilesMock.mockResolvedValue(reversedFiles)
    searchRuntimeFilePathsMock.mockResolvedValue({ files: [targetPath], truncated: false })

    const results: QuickOpenResults[] = []
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(createElement(Probe, { query: '', results }))
    })
    await flushMicrotasks()
    expect(listRuntimeFilesMock).toHaveBeenCalledTimes(1)
    expect(listRuntimeFilesMock.mock.calls[0]?.[1]?.maxResults).toBe(QUICK_OPEN_LISTING_MAX_RESULTS)
    expect(searchRuntimeFilePathsMock).not.toHaveBeenCalled()
    expect(results.at(-1)?.display.items.map((item) => item.path)).toEqual(sortedFiles.slice(0, 50))
    expect(results.at(-1)?.display.items).toHaveLength(50)

    await act(async () => {
      root.render(createElement(Probe, { query: 'target', results }))
    })
    await flushMicrotasks()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30)
    })
    await flushMicrotasks()
    expect(searchRuntimeFilePathsMock).toHaveBeenCalledTimes(1)
    expect(listRuntimeFilesMock).toHaveBeenCalledTimes(1)
    expect(results.at(-1)?.display.items.map((item) => item.path)).toEqual([targetPath])

    // Clearing the query goes back to the full host listing, not the previous search page.
    await act(async () => {
      root.render(createElement(Probe, { query: '', results }))
    })
    await flushMicrotasks()
    expect(listRuntimeFilesMock).toHaveBeenCalledTimes(2)
    expect(listRuntimeFilesMock.mock.calls[1]?.[1]?.maxResults).toBe(QUICK_OPEN_LISTING_MAX_RESULTS)
    expect(searchRuntimeFilePathsMock).toHaveBeenCalledTimes(1)
    expect(results.at(-1)?.loading).toBe(false)
    expect(results.at(-1)?.isSelectionStale).toBe(false)
    expect(results.at(-1)?.display.items.map((item) => item.path)).toEqual(sortedFiles.slice(0, 50))
    expect(results.at(-1)?.display.items).toHaveLength(50)
  })
})
