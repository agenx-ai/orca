// @vitest-environment happy-dom

import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  loadScmWorkspaceLayout,
  scmLayoutScopeKey
} from '@/lib/source-control/scm-view/scm-layout-persistence'
import { ScmPaneStack, type ScmPaneSpec } from './scm-pane-stack'

class StubResizeObserver {
  observe(): void {}
  disconnect(): void {}
  unobserve(): void {}
}

const ORIGINAL_CLIENT_HEIGHT = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'clientHeight'
)
const ORIGINAL_SCROLL_HEIGHT = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'scrollHeight'
)
const ORIGINAL_SCROLL_TOP = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTop')

const scrollTops = new WeakMap<HTMLElement, number>()

function isPaneBody(element: HTMLElement): boolean {
  return (
    element.classList.contains('overflow-auto') &&
    element.parentElement?.hasAttribute('data-scm-pane-id') === true
  )
}

function bodyMetric(element: HTMLElement, key: 'clientHeight' | 'scrollHeight'): number {
  if (element.hasAttribute('data-scm-pane-stack')) {
    return 600
  }
  if (!isPaneBody(element)) {
    return 0
  }
  return key === 'clientHeight' ? 200 : 1000
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('ResizeObserver', StubResizeObserver)
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return bodyMetric(this, 'clientHeight')
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return bodyMetric(this, 'scrollHeight')
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      return scrollTops.get(this) ?? 0
    },
    set(this: HTMLElement, value: number) {
      const max = Math.max(0, this.scrollHeight - this.clientHeight)
      scrollTops.set(this, Math.max(0, Math.min(value, max)))
    }
  })
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
  if (ORIGINAL_CLIENT_HEIGHT) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', ORIGINAL_CLIENT_HEIGHT)
  }
  if (ORIGINAL_SCROLL_HEIGHT) {
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', ORIGINAL_SCROLL_HEIGHT)
  }
  if (ORIGINAL_SCROLL_TOP) {
    Object.defineProperty(HTMLElement.prototype, 'scrollTop', ORIGINAL_SCROLL_TOP)
  }
})

const PANES: readonly ScmPaneSpec[] = [
  { id: 'repositories', title: 'Repositories', children: <div>repositories</div> },
  { id: 'changes', title: 'Changes', children: <div>changes</div> },
  { id: 'views', title: 'Commits', children: <div>views</div> }
]

function renderStack(layoutKey: string) {
  return render(
    <TooltipProvider>
      <ScmPaneStack layoutKey={layoutKey} panes={PANES} />
    </TooltipProvider>
  )
}

function paneBody(id: 'repositories' | 'changes' | 'views'): HTMLElement {
  const pane = document.querySelector<HTMLElement>(`[data-scm-pane-id="${id}"]`)
  const headerButton = pane?.querySelector<HTMLElement>('[data-scm-pane-header] button')
  const bodyId = headerButton?.getAttribute('aria-controls')
  const body = bodyId ? document.getElementById(bodyId) : null
  if (!body) {
    throw new Error(`Missing pane body ${id}`)
  }
  return body
}

function scrollPane(id: 'repositories' | 'changes' | 'views', top: number): void {
  const body = paneBody(id)
  body.scrollTop = top
  fireEvent.scroll(body)
}

function readTops(): Record<'repositories' | 'changes' | 'views', number> {
  return {
    repositories: paneBody('repositories').scrollTop,
    changes: paneBody('changes').scrollTop,
    views: paneBody('views').scrollTop
  }
}

describe('three pane scroll persistence', () => {
  it('keeps separate scroll offsets per pane and scope across workspace switches, reopen and host isolation', () => {
    const scopeA = scmLayoutScopeKey('local', 'folder:a')
    const scopeB = scmLayoutScopeKey('local', 'folder:b')
    const scopeAOtherHost = scmLayoutScopeKey('ssh:target', 'folder:a')

    const view = renderStack(scopeA)
    const bodiesBefore = {
      repositories: paneBody('repositories'),
      changes: paneBody('changes'),
      views: paneBody('views')
    }
    scrollPane('repositories', 110)
    scrollPane('changes', 220)
    scrollPane('views', 330)

    view.rerender(
      <TooltipProvider>
        <ScmPaneStack layoutKey={scopeB} panes={PANES} />
      </TooltipProvider>
    )
    expect(readTops()).toEqual({ repositories: 0, changes: 0, views: 0 })
    expect(loadScmWorkspaceLayout(scopeA).paneScrollTops).toEqual({
      repositories: 110,
      changes: 220,
      views: 330
    })

    scrollPane('repositories', 44)
    scrollPane('changes', 55)
    scrollPane('views', 66)

    view.rerender(
      <TooltipProvider>
        <ScmPaneStack layoutKey={scopeAOtherHost} panes={PANES} />
      </TooltipProvider>
    )
    expect(readTops()).toEqual({ repositories: 0, changes: 0, views: 0 })
    expect(loadScmWorkspaceLayout(scopeAOtherHost).paneScrollTops).toBeUndefined()
    expect(loadScmWorkspaceLayout(scopeB).paneScrollTops).toEqual({
      repositories: 44,
      changes: 55,
      views: 66
    })

    view.rerender(
      <TooltipProvider>
        <ScmPaneStack layoutKey={scopeA} panes={PANES} />
      </TooltipProvider>
    )
    expect(readTops()).toEqual({ repositories: 110, changes: 220, views: 330 })
    expect(paneBody('views')).toBe(bodiesBefore.views)

    view.unmount()
    renderStack(scopeA)
    expect(readTops()).toEqual({ repositories: 110, changes: 220, views: 330 })
  })
})
