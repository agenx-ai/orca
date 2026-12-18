// @vitest-environment happy-dom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  loadScmWorkspaceLayout,
  saveScmWorkspaceLayout,
  scmLayoutScopeKey
} from '@/lib/source-control/scm-view/scm-layout-persistence'
import { useScmPaneScrollTop } from './use-scm-pane-scroll'

class NoopResizeObserver {
  observe(): void {}
  disconnect(): void {}
}

type ScrollableBox = {
  element: HTMLDivElement
  spacer: HTMLDivElement
  setMetrics: (metrics: { clientHeight?: number; scrollHeight?: number }) => void
}

function makeScrollableBox(clientHeight: number, scrollHeight: number): ScrollableBox {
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
    setMetrics: ({ clientHeight: nextClient, scrollHeight: nextScroll }) => {
      if (nextClient !== undefined) {
        currentClientHeight = nextClient
      }
      if (nextScroll !== undefined) {
        currentScrollHeight = nextScroll
      }
      const max = Math.max(0, currentScrollHeight - currentClientHeight)
      if (currentScrollTop > max) {
        currentScrollTop = max
      }
    }
  }
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('ResizeObserver', NoopResizeObserver)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('useScmPaneScrollTop', () => {
  it('resets a reused element to top when switching to a scope with no saved offset', () => {
    const scopeA = scmLayoutScopeKey('local', 'folder:a')
    const scopeB = scmLayoutScopeKey('local', 'folder:b')
    saveScmWorkspaceLayout(scopeA, { paneScrollTops: { changes: 240 } })

    const box = makeScrollableBox(200, 1000)
    const { rerender } = renderHook(
      ({ layoutKey }) => useScmPaneScrollTop(box.element, layoutKey, 'changes'),
      { initialProps: { layoutKey: scopeA } }
    )
    expect(box.element.scrollTop).toBe(240)

    rerender({ layoutKey: scopeB })
    expect(box.element.scrollTop).toBe(0)
    // Browser async scroll event from resetting to 0 must not pollute the new scope.
    box.element.dispatchEvent(new Event('scroll'))
    expect(loadScmWorkspaceLayout(scopeB).paneScrollTops).toBeUndefined()
    expect(loadScmWorkspaceLayout(scopeA).paneScrollTops?.changes).toBe(240)
  })

  it('ignores browser clamping on an empty container and restores once virtualized style.height grows', async () => {
    const scope = scmLayoutScopeKey('local', 'folder:a')
    saveScmWorkspaceLayout(scope, { paneScrollTops: { changes: 300 } })

    const box = makeScrollableBox(200, 200)
    const { unmount } = renderHook(() => useScmPaneScrollTop(box.element, scope, 'changes'))
    expect(box.element.scrollTop).toBe(0)

    // Repeated clamp scroll events at 0 while content is empty must neither cancel restore nor save 0.
    box.element.dispatchEvent(new Event('scroll'))
    box.element.dispatchEvent(new Event('scroll'))
    expect(loadScmWorkspaceLayout(scope).paneScrollTops?.changes).toBe(300)

    // Virtualized spacer updates style.height without adding DOM nodes.
    await act(async () => {
      box.setMetrics({ scrollHeight: 900 })
      box.spacer.style.height = '900px'
      await Promise.resolve()
    })

    expect(box.element.scrollTop).toBe(300)
    unmount()
    expect(loadScmWorkspaceLayout(scope).paneScrollTops?.changes).toBe(300)
  })

  it('persists a real user scroll back to top after restore or during partial load', () => {
    const scope = scmLayoutScopeKey('local', 'folder:a')
    saveScmWorkspaceLayout(scope, { paneScrollTops: { changes: 250 } })

    const box = makeScrollableBox(200, 1000)
    const { unmount } = renderHook(() => useScmPaneScrollTop(box.element, scope, 'changes'))
    expect(box.element.scrollTop).toBe(250)

    // Programmatic scroll event at 250 is ignored; user scrolling back to 0 is recorded and flushed.
    box.element.dispatchEvent(new Event('scroll'))
    box.element.scrollTop = 0
    box.element.dispatchEvent(new Event('scroll'))
    unmount()

    expect(loadScmWorkspaceLayout(scope).paneScrollTops?.changes).toBe(0)
  })
})
