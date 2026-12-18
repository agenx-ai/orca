// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SCM_PANE_HEADER_PX, SCM_PANE_MIN_BODY_PX } from './scm-pane-layout'
import { ScmPaneStack, type ScmPaneSpec } from './scm-pane-stack'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback,
  useIntlLocale: () => 'en-US'
}))

const PANES: ScmPaneSpec[] = [
  {
    id: 'repositories',
    title: 'Repositories',
    lockedBodyPx: 66,
    menu: <DropdownMenuItem>Sort by discovery</DropdownMenuItem>,
    children: <div>repositories body</div>
  },
  {
    id: 'changes',
    title: 'Changes',
    menu: <DropdownMenuItem>View as tree</DropdownMenuItem>,
    children: <div>changes body</div>
  },
  {
    id: 'views',
    title: 'Commits',
    children: <div>views body</div>
  }
]

function Stack({
  layoutKey,
  height = 480
}: {
  layoutKey: string
  height?: number
}): React.JSX.Element {
  return (
    <div data-test-height={height}>
      <TooltipProvider>
        <ScmPaneStack layoutKey={layoutKey} panes={PANES} />
      </TooltipProvider>
    </div>
  )
}

function pane(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-scm-pane-id="${id}"]`)
  if (!element) {
    throw new Error(`Missing pane ${id}`)
  }
  return element
}

function storedLayout(layoutKey: string): Record<string, unknown> {
  const raw = window.localStorage.getItem('orca.scm.layout.v1')
  if (!raw) {
    return {}
  }
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {}
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (key === layoutKey && typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value))
    }
  }
  return {}
}

async function openPaneMenu(id: string): Promise<HTMLElement> {
  const more = pane(id).querySelector<HTMLButtonElement>('button[aria-haspopup]')
  if (!more) {
    throw new Error(`Missing menu trigger for ${id}`)
  }
  fireEvent.pointerDown(more, { button: 0, pointerType: 'mouse' })
  return screen.findByRole('menu')
}

class StubResizeObserver {
  observe(): void {}
  disconnect(): void {}
  unobserve(): void {}
}

const ORIGINAL_CLIENT_HEIGHT = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'clientHeight'
)
const ORIGINAL_OFFSET_HEIGHT = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'offsetHeight'
)

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('ResizeObserver', StubResizeObserver)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hasAttribute('data-scm-pane-stack')) {
        const host = this.parentElement?.closest('[data-test-height]')
        return host ? Number(host.getAttribute('data-test-height')) : 480
      }
      return 0
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hasAttribute('data-scm-pane-id')) {
        return Number.parseFloat(this.style.height) || 242
      }
      return 0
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
  if (ORIGINAL_OFFSET_HEIGHT) {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', ORIGINAL_OFFSET_HEIGHT)
  }
})

describe('ScmPaneStack title, visibility and minimum layout', () => {
  it('collapses a pane from its title, hides and restores panes from the more menu, and keeps every header when short', async () => {
    render(<Stack layoutKey="ws:collapse" />)

    expect(screen.getByRole('button', { name: 'Changes' }).getAttribute('aria-expanded')).toBe(
      'true'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }))
    const collapsed = screen.getByRole('button', { name: 'Changes' })
    expect(collapsed.getAttribute('aria-expanded')).toBe('false')
    expect(window.getComputedStyle(pane('changes')).flexGrow).toBe('0')
    expect(window.getComputedStyle(pane('changes')).flexShrink).toBe('0')
    const body = document.getElementById(collapsed.getAttribute('aria-controls') ?? '')
    expect(body?.className).toContain('hidden')
    expect(storedLayout('ws:collapse')).toMatchObject({ panes: { collapsed: { changes: true } } })

    const menu = await openPaneMenu('repositories')
    const viewsToggle = screen.getByRole('menuitemcheckbox', { name: 'Commits' })
    expect(viewsToggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(viewsToggle)
    expect(document.querySelector('[data-scm-pane-id="views"]')).toBeNull()
    expect(storedLayout('ws:collapse')).toMatchObject({ panes: { hidden: { views: true } } })

    fireEvent.pointerDown(
      pane('repositories').querySelector<HTMLButtonElement>('button[aria-haspopup]')!,
      { button: 0, pointerType: 'mouse' }
    )
    const restoreMenu = await screen.findByRole('menu')
    expect(menu).not.toBe(restoreMenu)
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Commits' }).getAttribute('aria-checked')
    ).toBe('false')
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Commits' }))
    expect(document.querySelector('[data-scm-pane-id="views"]')).not.toBeNull()

    cleanup()
    render(<Stack layoutKey="ws:short" height={130} />)
    expect(screen.getByRole('button', { name: 'Repositories' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Changes' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Commits' })).toBeTruthy()
    const scale = (130 - 3 * SCM_PANE_HEADER_PX) / (66 + 2 * SCM_PANE_MIN_BODY_PX)
    expect(Number.parseFloat(pane('repositories').style.height)).toBeCloseTo(
      SCM_PANE_HEADER_PX + 66 * scale,
      3
    )
    expect(Number.parseFloat(pane('changes').style.minHeight)).toBeCloseTo(
      SCM_PANE_HEADER_PX + SCM_PANE_MIN_BODY_PX * scale,
      3
    )
  })
})

describe('ScmPaneStack sash persistence', () => {
  it('persists mouse and keyboard resizes per workspace and restores them after reload', async () => {
    const first = render(<Stack layoutKey="ws:one" />)
    const sash = screen.getAllByRole('separator').at(-1)
    if (!sash) {
      throw new Error('Missing pane sash')
    }
    fireEvent.mouseDown(sash, { clientY: 300, detail: 1 })
    fireEvent.mouseMove(window, { clientY: 180 })
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    })
    fireEvent.mouseUp(window, { clientY: 180 })
    expect(storedLayout('ws:one')).toMatchObject({
      panes: { grow: { changes: 18.182, views: 61.818 } }
    })

    fireEvent.keyDown(sash, { key: 'ArrowDown' })
    expect(storedLayout('ws:one')).toMatchObject({
      panes: { grow: { changes: 41.455, views: 38.545 } }
    })
    expect(storedLayout('ws:two')).toEqual({})

    first.unmount()
    const second = render(<Stack layoutKey="ws:two" />)
    expect(pane('changes').style.flexGrow).toBe('40')
    expect(pane('views').style.flexGrow).toBe('40')
    second.unmount()

    render(<Stack layoutKey="ws:one" />)
    expect(pane('changes').style.flexGrow).toBe('41.455')
    expect(pane('views').style.flexGrow).toBe('38.545')
  })
})
