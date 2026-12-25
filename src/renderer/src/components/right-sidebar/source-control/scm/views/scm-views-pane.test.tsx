// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ScmViewId } from './scm-view-registry'
import { useScmViewsPaneSpec } from './scm-views-pane-spec'
import { ScmPaneStack } from '../panes/scm-pane-stack'
import type { ScmRepo } from '../repos/scm-repo-types'

const viewMocks = vi.hoisted(() => ({
  unsupported: new Map<ScmViewId, string>(),
  selection: { activeKey: 'repo-a' }
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) =>
        text.replace(`{{${name}}}`, String(value)).replace(`{{${name}}}`, String(value)),
      fallback
    )
  },
  useIntlLocale: () => 'en-US'
}))

vi.mock('@/store/index', () => {
  const state = {}
  const subscribe = () => () => {}
  const useAppStore = Object.assign(
    (selector: (store: typeof state) => unknown) => selector(state),
    {
      getState: () => state,
      getInitialState: () => state,
      subscribe,
      subscribeKeys: subscribe
    }
  )
  return { useAppStore }
})

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback,
  getIntlLocale: () => 'en-US'
}))

vi.mock('@/lib/source-control/scm-view/scm-view-store', () => ({
  selectScmScopeKey: () => 'scope:views',
  selectScmPersistKey: () => 'persist:views',
  useScmSelection: () => viewMocks.selection
}))

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => false
}))

vi.mock('../../sync/git-graph-open-button', () => ({
  useGitGraphSupport: () => ({ support: true, recheck: () => {} }),
  gitGraphUpdateMessage: () => ''
}))

vi.mock('./use-scm-views-unsupported', () => ({
  useScmViewsUnsupported: () => viewMocks.unsupported
}))

vi.mock('./scm-views-body', async () => {
  const React = await import('react')
  const { GitHistoryCommitFiles } = await import('../../sync/git-history-commit-files')
  const { useScmViewsFilesLayout } = await import('./scm-views-files-layout-context')
  const entries = [
    { path: 'src/dir/a.ts', status: 'modified' as const },
    { path: 'src/dir/b.ts', status: 'modified' as const },
    { path: 'src/dir/c.ts', status: 'modified' as const },
    { path: 'src/dir/d.ts', status: 'modified' as const },
    { path: 'src/dir/e.ts', status: 'modified' as const },
    { path: 'docs/readme.md', status: 'modified' as const }
  ]
  function ViewsBody(): React.JSX.Element {
    const layout = useScmViewsFilesLayout()
    return React.createElement(
      'div',
      { 'data-testid': 'scm-views-body', 'data-layout': layout },
      React.createElement(GitHistoryCommitFiles, {
        state: { status: 'ready', entries },
        onOpenFile: () => {}
      })
    )
  }
  return { ScmViewsBody: ViewsBody }
})

const repo: ScmRepo = {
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
  const spec = useScmViewsPaneSpec({ repos: [repo] })
  return (
    <div data-test-height={420}>
      <TooltipProvider>
        <ScmPaneStack layoutKey="ws:views" panes={[{ ...spec, children: spec.children }]} />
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

beforeEach(() => {
  window.localStorage.clear()
  viewMocks.unsupported = new Map()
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

async function openViewsMenu(): Promise<HTMLElement> {
  const more = viewsPane().querySelector<HTMLButtonElement>('button[aria-label="More actions"]')
  if (!more) {
    throw new Error('Missing Views more actions button')
  }
  fireEvent.pointerDown(more, { button: 0, pointerType: 'mouse' })
  fireEvent.click(more)
  return waitFor(() => {
    const item = document.querySelector<HTMLElement>('[data-scm-view-menu-item="remotes"]')
    if (!item) {
      throw new Error('Views menu did not open')
    }
    return item
  })
}

describe('Views pane header and menu', () => {
  it('renders a vertical separator before the title actions and switches from an overflow menu item without moving the strip', async () => {
    render(<ViewsStack />)

    const actions = within(viewsPane()).getByTestId('scm-views-title-actions')
    const separator = actions.previousElementSibling
    expect(separator?.getAttribute('data-slot')).toBe('separator')
    expect(separator?.getAttribute('data-orientation')).toBe('vertical')
    expect(separator?.className).toContain('mx-0.5')
    expect(actions.parentElement?.querySelector('[data-testid="scm-views-refresh"]')).not.toBeNull()

    const strip = screen.getByTestId('scm-views-icon-strip')
    expect(strip.getAttribute('data-current-view')).toBe('commits')
    const iconsBefore = [...strip.querySelectorAll('[data-scm-view-icon]')].map((icon) =>
      icon.getAttribute('data-scm-view-icon')
    )
    expect(iconsBefore).toEqual(['commits', 'worktrees', 'branches'])
    expect(strip.querySelectorAll('button')).toHaveLength(3)
    const stripParent = strip.parentElement
    expect(strip.getAttribute('role')).toBe('toolbar')

    const overflow = await openViewsMenu()
    expect(overflow.getAttribute('data-scm-view-menu-item')).toBe('remotes')
    fireEvent.click(overflow)

    await waitFor(() =>
      expect(screen.getByTestId('scm-views-icon-strip').getAttribute('data-current-view')).toBe(
        'remotes'
      )
    )
    expect(screen.getByTestId('scm-views-icon-strip')).toBe(strip)
    expect(strip.parentElement).toBe(stripParent)
    expect(
      [...strip.querySelectorAll('[data-scm-view-icon]')].map((icon) =>
        icon.getAttribute('data-scm-view-icon')
      )
    ).toEqual(iconsBefore)
    expect(viewsPane().querySelector('[data-scm-pane-title]')?.textContent).toBe('Remotes')
    expect(window.localStorage.getItem('orca.scm.layout.v1')).toContain('"current":"remotes"')
  })

  it('disables capability-missing overflow views with the upgrade reason in place', async () => {
    viewMocks.unsupported = new Map<ScmViewId, string>([
      ['remotes', 'Update Orca on PVE to use Remotes'],
      ['stashes', 'Update Orca on PVE to use Stashes']
    ])
    render(<ViewsStack />)
    const remotes = await openViewsMenu()

    expect(remotes.getAttribute('aria-disabled')).toBe('true')
    expect(remotes.getAttribute('data-disabled')).not.toBeNull()
    expect(remotes.textContent).toContain('Remotes')
    expect(remotes.textContent).toContain('Update Orca on PVE to use Remotes')

    const stashes = document.querySelector<HTMLElement>('[data-scm-view-menu-item="stashes"]')
    expect(stashes?.getAttribute('aria-disabled')).toBe('true')
    expect(stashes?.textContent).toContain('Update Orca on PVE to use Stashes')

    const tags = document.querySelector<HTMLElement>('[data-scm-view-menu-item="tags"]')
    expect(tags?.getAttribute('aria-disabled')).not.toBe('true')
    expect(tags?.textContent).not.toContain('Update Orca')

    fireEvent.click(remotes)
    expect(screen.getByTestId('scm-views-icon-strip').getAttribute('data-current-view')).toBe(
      'commits'
    )
  })

  it('switches commit file layout from the menu, updates expanded file DOM and restores the choice when reopened', async () => {
    render(<ViewsStack />)
    expect(screen.getByTestId('scm-views-body').getAttribute('data-layout')).toBe('auto')
    expect(document.querySelectorAll('[data-testid="git-history-commit-dir"]').length).toBe(2)
    expect(document.querySelectorAll('[data-testid="git-history-commit-file"]').length).toBe(6)

    await openViewsMenu()
    const list = screen.getByTestId('scm-views-files-layout-list')
    fireEvent.click(list)
    await waitFor(() =>
      expect(screen.getByTestId('scm-views-body').getAttribute('data-layout')).toBe('list')
    )
    expect(document.querySelectorAll('[data-testid="git-history-commit-dir"]').length).toBe(0)
    expect(screen.getAllByTestId('git-history-commit-file')).toHaveLength(6)
    expect(window.localStorage.getItem('orca.scm.views.filesLayout')).toBe('list')

    cleanup()
    render(<ViewsStack />)
    expect(screen.getByTestId('scm-views-body').getAttribute('data-layout')).toBe('list')
    await openViewsMenu()
    const listAgain = screen.getByTestId('scm-views-files-layout-list')
    expect(listAgain.getAttribute('aria-checked')).toBe('true')
    const tree = screen.getByTestId('scm-views-files-layout-tree')
    expect(tree.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(tree)
    await waitFor(() =>
      expect(screen.getByTestId('scm-views-body').getAttribute('data-layout')).toBe('tree')
    )
    expect(screen.getAllByTestId('git-history-commit-dir').length).toBe(2)
    expect(screen.getAllByTestId('git-history-commit-file')).toHaveLength(6)
    expect(window.localStorage.getItem('orca.scm.views.filesLayout')).toBe('tree')

    cleanup()
    render(<ViewsStack />)
    expect(screen.getByTestId('scm-views-body').getAttribute('data-layout')).toBe('tree')
    expect(screen.getAllByTestId('git-history-commit-dir').length).toBe(2)
  })
})
