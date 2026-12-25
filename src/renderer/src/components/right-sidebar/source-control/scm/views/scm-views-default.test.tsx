// @vitest-environment happy-dom
import React from 'react'

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  loadScmDefaultView,
  saveScmWorkspaceLayout
} from '@/lib/source-control/scm-view/scm-layout-persistence'
import type { ScmRepo } from '../repos/scm-repo-types'
import { ScmPaneStack } from '../panes/scm-pane-stack'
import { useScmViewsPaneSpec } from './scm-views-pane-spec'

const viewMocks = vi.hoisted(() => ({
  scopeKey: 'scope:a',
  persistKey: 'persist:ws-a',
  selection: { activeKey: 'repo-a' }
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  },
  useIntlLocale: () => 'en-US'
}))
vi.mock('@/store/index', () => ({
  useAppStore: (selector: (state: unknown) => unknown) => selector({})
}))
vi.mock('@/i18n/i18n', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  translate: (_key: string, fallback: string) => fallback,
  getIntlLocale: () => 'en-US'
}))
vi.mock('@/lib/source-control/scm-view/scm-view-store', () => ({
  selectScmScopeKey: () => viewMocks.scopeKey,
  selectScmPersistKey: () => viewMocks.persistKey,
  useScmSelection: () => viewMocks.selection
}))
vi.mock('./use-scm-views-unsupported', () => ({
  useScmViewsUnsupported: () => new Map()
}))
vi.mock('./scm-views-body', () => ({
  ScmViewsBody: () => <div data-testid="mock-views-body" />
}))
vi.mock('./commits/commits-title-actions', () => ({
  CommitsTitleActions: () => null
}))

const REPO: ScmRepo = {
  key: 'repo-a',
  origin: 'nested',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-a',
  worktreePath: '/workspace/a',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'a',
  pathLabel: 'a',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: { relativePath: 'a', displayName: 'a', depth: 1, branch: 'main' },
  initialBranch: 'main'
}

function ViewsStack(): React.JSX.Element {
  const spec = useScmViewsPaneSpec({ repos: [REPO] })
  return (
    <div data-test-height={420}>
      <TooltipProvider>
        <ScmPaneStack layoutKey="ws:views-default" panes={[{ ...spec, children: spec.children }]} />
      </TooltipProvider>
    </div>
  )
}

function viewsPane(): HTMLElement {
  const pane = document.querySelector<HTMLElement>('[data-scm-pane-id="views"]')
  if (!pane) {
    throw new Error('Missing Views pane')
  }
  return pane
}

class StubResizeObserver {
  observe(): void {}
  disconnect(): void {}
  unobserve(): void {}
}

const ORIGINAL_GET_BOUNDING_RECT = HTMLElement.prototype.getBoundingClientRect
const ORIGINAL_GET_CONTEXT = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext'
)
const ORIGINAL_CLIENT_HEIGHT = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'clientHeight'
)

function setMeasuredHeaderWidth(width: number): void {
  const rect = (value: number): DOMRect => ({
    x: 0,
    y: 0,
    width: value,
    height: 22,
    top: 0,
    left: 0,
    right: value,
    bottom: 22,
    toJSON: () => ({})
  })
  Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value(this: HTMLElement) {
      if (this.hasAttribute('data-scm-pane-header')) {
        return rect(width)
      }
      return ORIGINAL_GET_BOUNDING_RECT.call(this)
    }
  })
}

async function openPaneMenu(): Promise<void> {
  const more = viewsPane().querySelector<HTMLButtonElement>('button[aria-label="More actions"]')
  if (!more) {
    throw new Error('Missing Views more actions button')
  }
  fireEvent.pointerDown(more, { button: 0, pointerType: 'mouse' })
  fireEvent.click(more)
  await waitFor(() => {
    expect(document.querySelector('[data-scm-view-menu-item="remotes"]')).not.toBeNull()
  })
}

async function openSelectedIconMenu(id: string): Promise<void> {
  const button = document.querySelector<HTMLButtonElement>(`[data-scm-view-icon="${id}"]`)
  if (!button) {
    throw new Error(`Missing view icon ${id}`)
  }
  fireEvent.pointerDown(button, { button: 0, pointerType: 'mouse' })
  fireEvent.click(button)
  await waitFor(() => {
    expect(screen.getByText('Set as Default')).toBeTruthy()
  })
}

function setAsDefaultItem(): HTMLElement {
  return screen.getByText('Set as Default')
}

function setCurrentView(id: string): void {
  saveScmWorkspaceLayout(viewMocks.persistKey, { views: { current: id } })
}

beforeEach(() => {
  window.localStorage.clear()
  viewMocks.scopeKey = 'scope:a'
  viewMocks.persistKey = 'persist:ws-a'
  vi.stubGlobal('ResizeObserver', StubResizeObserver)
  setMeasuredHeaderWidth(280)
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => ({
      font: '',
      letterSpacing: '',
      measureText: (text: string) => ({ width: text.length * 6 })
    })
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hasAttribute('data-scm-pane-stack')) {
        const host = this.parentElement?.closest('[data-test-height]')
        return host ? Number(host.getAttribute('data-test-height')) : 420
      }
      return 0
    }
  })
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
  Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: ORIGINAL_GET_BOUNDING_RECT
  })
  if (ORIGINAL_GET_CONTEXT) {
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', ORIGINAL_GET_CONTEXT)
  }
  if (ORIGINAL_CLIENT_HEIGHT) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', ORIGINAL_CLIENT_HEIGHT)
  }
})

describe('Views default selection', () => {
  it('sets the default from the selected visible icon, disables it when already default, and selects it in a new workspace', async () => {
    render(<ViewsStack />)
    const branches = document.querySelector<HTMLButtonElement>('[data-scm-view-icon="branches"]')
    if (!branches) {
      throw new Error('Missing branches icon')
    }
    fireEvent.click(branches)
    await waitFor(() =>
      expect(screen.getByTestId('scm-views-icon-strip').getAttribute('data-current-view')).toBe(
        'branches'
      )
    )
    await openSelectedIconMenu('branches')
    const enabled = setAsDefaultItem()
    expect(enabled.getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.click(enabled)
    expect(loadScmDefaultView()).toBe('branches')

    await openSelectedIconMenu('branches')
    expect(setAsDefaultItem().getAttribute('aria-disabled')).toBe('true')

    cleanup()
    viewMocks.scopeKey = 'scope:new'
    viewMocks.persistKey = 'persist:ws-new'
    render(<ViewsStack />)
    expect(screen.getByTestId('scm-views-icon-strip').getAttribute('data-current-view')).toBe(
      'branches'
    )
    expect(within(viewsPane()).getByTestId('mock-views-body')).toBeTruthy()
    expect(viewsPane().querySelector('[data-scm-pane-title]')?.textContent).toBe('Branches')
  })

  it('sets the default from the narrow overflow menu for a hidden selected view and reopens with it', async () => {
    setMeasuredHeaderWidth(250)
    setCurrentView('remotes')
    render(<ViewsStack />)
    expect(screen.getByTestId('scm-views-icon-strip').getAttribute('data-current-view')).toBe(
      'remotes'
    )
    expect(document.querySelectorAll('[data-scm-view-icon]')).toHaveLength(2)

    await openPaneMenu()
    const selected = document.querySelector<HTMLElement>('[data-scm-view-menu-item="remotes"]')
    expect(selected?.getAttribute('aria-checked')).toBe('true')
    const setDefault = setAsDefaultItem()
    expect(setDefault.getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.click(setDefault)
    expect(loadScmDefaultView()).toBe('remotes')

    cleanup()
    viewMocks.scopeKey = 'scope:new'
    viewMocks.persistKey = 'persist:ws-new'
    render(<ViewsStack />)
    expect(screen.getByTestId('scm-views-icon-strip').getAttribute('data-current-view')).toBe(
      'remotes'
    )
    expect(viewsPane().querySelector('[data-scm-pane-title]')?.textContent).toBe('Remotes')
    await openPaneMenu()
    expect(
      document
        .querySelector<HTMLElement>('[data-scm-view-menu-item="remotes"]')
        ?.getAttribute('aria-checked')
    ).toBe('true')
    expect(setAsDefaultItem().getAttribute('aria-disabled')).toBe('true')
  })
})
