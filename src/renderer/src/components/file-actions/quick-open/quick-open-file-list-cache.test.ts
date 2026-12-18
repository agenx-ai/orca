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

import { useRuntimeFileListForWorktree, type RuntimeFileListState } from './quick-open-file-list'
import { clearQuickOpenRendererListingCache } from './quick-open-renderer-listing-cache'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { Worktree } from '../../../../../shared/worktree/types'
import { QUICK_OPEN_LISTING_MAX_RESULTS } from '../../../../../shared/quick-open/quick-open-listing-limits'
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

function Probe({
  enabled,
  worktreeId,
  query,
  retainPreviousResults,
  states
}: {
  enabled: boolean
  worktreeId: string | null
  query?: string
  retainPreviousResults?: boolean
  states: RuntimeFileListState[]
}): null {
  states.push(
    useRuntimeFileListForWorktree({
      enabled,
      worktreeId,
      query,
      retainPreviousResults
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

describe('useRuntimeFileListForWorktree renderer caching & result retention', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clearQuickOpenRendererListingCache()
    useAppStore.setState(initialAppState, true)
    listRuntimeFilesMock.mockReset().mockResolvedValue(['src/a.ts', 'src/b.ts'])
    cancelRuntimeFileListMock.mockReset()
    searchRuntimeFilePathsMock
      .mockReset()
      .mockResolvedValue({ files: ['src/a.ts'], truncated: false })
    supportsCapabilitiesMock.mockReset().mockResolvedValue([false])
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

  it('retains previous results while typing without flashing back to loading', async () => {
    seedRemoteWorktree()
    supportsCapabilitiesMock.mockResolvedValue([true])
    listRuntimeFilesMock.mockResolvedValueOnce(['src/alpha.ts', 'src/beta.ts'])
    const deferred: {
      resolve: ((value: { files: string[]; truncated: boolean }) => void) | null
    } = { resolve: null }
    searchRuntimeFilePathsMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deferred.resolve = resolve
        })
    )

    const states: RuntimeFileListState[] = []
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(
        createElement(Probe, {
          enabled: true,
          worktreeId: 'wt-remote',
          query: '',
          retainPreviousResults: true,
          states
        })
      )
    })
    await flushMicrotasks()
    expect(states.at(-1)?.files).toEqual(['src/alpha.ts', 'src/beta.ts'])
    expect(states.at(-1)?.loading).toBe(false)
    // An empty query lists the full inventory like upstream, not a capped search page.
    expect(listRuntimeFilesMock.mock.calls[0]?.[1]?.maxResults).toBe(QUICK_OPEN_LISTING_MAX_RESULTS)
    expect(searchRuntimeFilePathsMock).not.toHaveBeenCalled()

    // User types 'al': previous results remain visible and loading does not flash true.
    await act(async () => {
      root.render(
        createElement(Probe, {
          enabled: true,
          worktreeId: 'wt-remote',
          query: 'al',
          retainPreviousResults: true,
          states
        })
      )
    })
    expect(states.at(-1)?.files).toEqual(['src/alpha.ts', 'src/beta.ts'])
    expect(states.at(-1)?.loading).toBe(false)
    expect(states.at(-1)?.refreshing).toBe(true)

    // New orcad uses 25ms debounce.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30)
    })
    // Only the typed query searches; the empty query already used the full listing.
    expect(searchRuntimeFilePathsMock).toHaveBeenCalledTimes(1)
    expect(states.at(-1)?.files).toEqual(['src/alpha.ts', 'src/beta.ts'])
    expect(states.at(-1)?.loading).toBe(false)

    deferred.resolve?.({ files: ['src/alpha.ts'], truncated: false })
    await flushMicrotasks()
    expect(states.at(-1)?.files).toEqual(['src/alpha.ts'])
    expect(states.at(-1)?.refreshing).toBe(false)
  })

  it('seeds immediately from renderer cache on reopen and refreshes in background', async () => {
    seedRemoteWorktree()
    supportsCapabilitiesMock.mockResolvedValue([true])
    listRuntimeFilesMock
      .mockResolvedValueOnce(['src/cached.ts'])
      .mockResolvedValueOnce(['src/cached.ts', 'src/fresh.ts'])

    const statesFirst: RuntimeFileListState[] = []
    const c1 = document.createElement('div')
    document.body.appendChild(c1)
    const r1 = createRoot(c1)
    roots.push(r1)

    await act(async () => {
      r1.render(
        createElement(Probe, {
          enabled: true,
          worktreeId: 'wt-remote',
          query: '',
          retainPreviousResults: true,
          states: statesFirst
        })
      )
    })
    await flushMicrotasks()
    expect(statesFirst.at(-1)?.files).toEqual(['src/cached.ts'])
    await act(async () => {
      r1.unmount()
    })

    // Reopen Quick Open: first render immediately shows cached listing without loading spinner.
    const statesSecond: RuntimeFileListState[] = []
    const c2 = document.createElement('div')
    document.body.appendChild(c2)
    const r2 = createRoot(c2)
    roots.push(r2)

    await act(async () => {
      r2.render(
        createElement(Probe, {
          enabled: true,
          worktreeId: 'wt-remote',
          query: '',
          retainPreviousResults: true,
          states: statesSecond
        })
      )
    })
    expect(statesSecond[0]?.files).toEqual(['src/cached.ts'])
    expect(statesSecond[0]?.loading).toBe(false)

    await flushMicrotasks()
    expect(statesSecond.at(-1)?.files).toEqual(['src/cached.ts', 'src/fresh.ts'])
  })

  it('keeps legacy 120ms debounce and listRuntimeFiles on older orcad without cached capability', async () => {
    seedRemoteWorktree()
    supportsCapabilitiesMock.mockResolvedValue([false])
    listRuntimeFilesMock.mockResolvedValueOnce(['src/legacy.ts'])
    searchRuntimeFilePathsMock.mockResolvedValueOnce({ files: ['src/legacy.ts'], truncated: false })

    const states: RuntimeFileListState[] = []
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(
        createElement(Probe, {
          enabled: true,
          worktreeId: 'wt-remote',
          query: '',
          retainPreviousResults: true,
          states
        })
      )
    })
    await flushMicrotasks()
    expect(listRuntimeFilesMock).toHaveBeenCalledTimes(1)

    await act(async () => {
      root.render(
        createElement(Probe, {
          enabled: true,
          worktreeId: 'wt-remote',
          query: 'leg',
          retainPreviousResults: true,
          states
        })
      )
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60)
    })
    expect(searchRuntimeFilePathsMock).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(70)
    })
    await flushMicrotasks()
    expect(searchRuntimeFilePathsMock).toHaveBeenCalledTimes(1)
  })
})
