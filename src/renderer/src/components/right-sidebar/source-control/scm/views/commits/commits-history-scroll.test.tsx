// @vitest-environment happy-dom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  GitHistoryItem,
  GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'
import {
  loadScmWorkspaceLayout,
  saveScmWorkspaceLayout,
  scmLayoutScopeKey
} from '@/lib/source-control/scm-view/scm-layout-persistence'
import { useScmPaneScrollTop } from '../../panes/use-scm-pane-scroll'
import {
  loadCommitsPages,
  type CommitsPageFetch,
  type CommitsPageRequest
} from './commits-history-pages'

class NoopResizeObserver {
  observe(): void {}
  disconnect(): void {}
  unobserve(): void {}
}

function commit(index: number): GitHistoryItem {
  return {
    id: `c${index}`,
    parentIds: index > 0 ? [`c${index + 1}`] : [],
    subject: `commit ${index}`,
    message: `commit ${index}`
  }
}

function historyPage(
  items: GitHistoryItem[],
  extra: Partial<GitHistoryResult> = {}
): GitHistoryResult {
  return {
    items,
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50,
    ...extra
  }
}

function pagingHost(total: number): {
  fetch: CommitsPageFetch
  requests: CommitsPageRequest[]
} {
  const requests: CommitsPageRequest[] = []
  const all = Array.from({ length: total }, (_, index) => commit(index))
  const fetch: CommitsPageFetch = async (request) => {
    requests.push(request)
    if (request.historyToken !== undefined && request.historyToken !== 'snap-1') {
      return historyPage([], { historyChanged: true })
    }
    const start = request.skip
    const slice = all.slice(start, start + request.limit)
    return historyPage(slice, {
      hasMore: start + request.limit < total,
      limit: request.limit,
      skip: request.skip,
      historyToken: 'snap-1'
    })
  }
  return { fetch, requests }
}

function makeScrollableBox(clientHeight: number, scrollHeight: number) {
  const element = document.createElement('div')
  const spacer = document.createElement('div')
  element.appendChild(spacer)
  let currentClientHeight = clientHeight
  let currentScrollHeight = scrollHeight
  let currentScrollTop = 0
  Object.defineProperties(element, {
    clientHeight: {
      configurable: true,
      get: () => currentClientHeight
    },
    scrollHeight: {
      configurable: true,
      get: () => currentScrollHeight
    },
    scrollTop: {
      configurable: true,
      get: () => currentScrollTop,
      set: (value: number) => {
        const max = Math.max(0, currentScrollHeight - currentClientHeight)
        currentScrollTop = Math.max(0, Math.min(value, max))
      }
    }
  })
  return {
    element,
    spacer,
    setScrollHeight: (nextHeight: number) => {
      currentScrollHeight = nextHeight
    }
  }
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('ResizeObserver', NoopResizeObserver)
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

describe('commits deep paging and scroll restore interruption', () => {
  it('restores a saved deep scroll as pages arrive and lets a user scroll interrupt the pending restore', async () => {
    const scope = scmLayoutScopeKey('local', 'folder:views-deep')
    saveScmWorkspaceLayout(scope, { paneScrollTops: { views: 900 } })
    const host = pagingHost(1000)
    const box = makeScrollableBox(200, 400)
    const { unmount } = renderHook(() => useScmPaneScrollTop(box.element, scope, 'views'))

    // Clamping while only the first page is present neither cancels nor overwrites 900.
    expect(box.element.scrollTop).toBe(200)
    box.element.dispatchEvent(new Event('scroll'))
    expect(loadScmWorkspaceLayout(scope).paneScrollTops?.views).toBe(900)

    const first = await loadCommitsPages(host.fetch, null, 50)
    const second = await loadCommitsPages(host.fetch, first, 100)
    expect(second?.items).toHaveLength(100)
    await act(async () => {
      box.setScrollHeight(800)
      box.spacer.style.height = '800px'
      await Promise.resolve()
    })
    expect(box.element.scrollTop).toBe(600)
    box.element.dispatchEvent(new Event('scroll'))

    // The user scrolls up while the saved target is still deeper: restore stops following the pages.
    box.element.scrollTop = 300
    box.element.dispatchEvent(new Event('scroll'))
    const third = await loadCommitsPages(host.fetch, second, 150)
    expect(third?.items).toHaveLength(150)
    await act(async () => {
      box.setScrollHeight(1200)
      box.spacer.style.height = '1200px'
      await Promise.resolve()
    })
    expect(box.element.scrollTop).toBe(300)

    unmount()
    expect(loadScmWorkspaceLayout(scope).paneScrollTops?.views).toBe(300)
    expect(host.requests).toEqual([
      { refs: 'head', limit: 50, skip: 0 },
      { refs: 'head', limit: 50, skip: 50, historyToken: 'snap-1' },
      { refs: 'head', limit: 50, skip: 100, historyToken: 'snap-1' }
    ])
  })
})
