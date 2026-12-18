// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ScmRepo } from '../repos/scm-repo-types'
import type { ScmRepositoriesModel } from '../repos/use-scm-repositories'
import { ScmPaneStack } from '../panes/scm-pane-stack'
import { useRepositoriesPaneSpec } from './repositories-pane-spec'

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
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback,
  getIntlLocale: () => 'en-US'
}))
const noticeMock = vi.hoisted(() => ({
  pathExists: vi.fn(async () => true)
}))
vi.mock('@/runtime/files/metadata/runtime-file-metadata-client', () => ({
  runtimePathExists: noticeMock.pathExists
}))
vi.mock('@/store/index', () => {
  const state = { runtimeEnvironments: [{ id: 'env-old', name: 'PVE Old' }] }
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
vi.mock('@/lib/source-control/scm-view/scm-view-store', () => ({
  selectScmPersistKey: () => 'persist:repo-sort'
}))
vi.mock('./submodule-actions-menu', () => ({
  useSubmoduleTasks: () => ({ entries: {}, run: () => {}, cancel: () => {} })
}))
vi.mock('./repositories-pane', async () => {
  const React = await import('react')
  type Row = {
    kind: 'repo' | 'uninitialized'
    key: string
    repo?: ScmRepo
    name?: string
    depth: number
  }
  type Notice = { id: string; text: string; testId?: string }
  function MockRepositoriesPane({
    rows,
    notices
  }: {
    rows: readonly Row[]
    notices: { leading: readonly Notice[]; trailing: readonly Notice[] }
  }): React.JSX.Element {
    return React.createElement(
      'div',
      { 'data-testid': 'mock-repo-rows' },
      ...rows.map((row) =>
        React.createElement(
          'div',
          {
            key: row.key,
            'data-testid': 'mock-repo-row',
            'data-name': row.kind === 'repo' ? row.repo?.name : row.name,
            'data-depth': row.depth
          },
          row.kind === 'repo' ? row.repo?.name : row.name
        )
      ),
      ...notices.trailing.map((notice) =>
        React.createElement(
          'div',
          { key: notice.id, 'data-testid': 'mock-repo-notice' },
          notice.text
        )
      )
    )
  }
  return { RepositoriesPane: MockRepositoriesPane }
})

const LOCAL = 'local' as const

function makeRepo(
  name: string,
  options: {
    path: string
    relativePath: string
    discoveryIndex: number
    parentKey?: string
  }
): ScmRepo {
  return {
    key: `local::${name}`,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: `wt-${name}`,
    worktreePath: options.path,
    executionHostId: LOCAL,
    connectionId: null,
    target: { kind: 'local' },
    name,
    pathLabel: options.relativePath,
    hostLabel: null,
    parentKey: options.parentKey ?? null,
    discoveryIndex: options.discoveryIndex,
    supportsHostedReview: false,
    nested: {
      relativePath: options.relativePath,
      displayName: name,
      depth: 1,
      branch: 'main'
    },
    initialBranch: 'main'
  }
}

const REPOS: ScmRepo[] = [
  makeRepo('zz-root', { path: '/folder', relativePath: '.', discoveryIndex: 9 }),
  makeRepo('gamma', { path: '/folder/z/gamma', relativePath: 'gamma', discoveryIndex: 1 }),
  makeRepo('beta', { path: '/folder/m/beta', relativePath: 'beta', discoveryIndex: 3 }),
  makeRepo('child', {
    path: '/folder/m/beta/child',
    relativePath: 'beta/child',
    discoveryIndex: 0,
    parentKey: 'local::beta'
  }),
  makeRepo('delta', { path: '/folder/a/delta', relativePath: 'delta', discoveryIndex: 5 })
]

function makeModel(): ScmRepositoriesModel {
  return {
    repos: REPOS,
    scopeKey: 'folder:root',
    folder: null,
    nestedSupport: 'none',
    rootRepoSupported: true,
    scan: null,
    disconnected: false,
    refreshSettings: null
  }
}

function SortPane(): React.JSX.Element {
  const spec = useRepositoriesPaneSpec({ model: makeModel(), refreshRepo: async () => {} })
  return (
    <div data-test-height={420}>
      <TooltipProvider>
        <ScmPaneStack layoutKey="ws:repo-sort" panes={[{ ...spec, children: spec.children }]} />
      </TooltipProvider>
    </div>
  )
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

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('ResizeObserver', StubResizeObserver)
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
  if (ORIGINAL_CLIENT_HEIGHT) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', ORIGINAL_CLIENT_HEIGHT)
  }
})

function displayed(): { names: string[]; depths: string[] } {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="mock-repo-row"]')]
  return {
    names: rows.map((row) => row.getAttribute('data-name') ?? ''),
    depths: rows.map((row) => row.getAttribute('data-depth') ?? '')
  }
}

function storedSort(): string | undefined {
  const raw = window.localStorage.getItem('orca.scm.layout.v1')
  if (!raw) {
    return undefined
  }
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined
  }
  const entry = Object.entries(parsed).find(([key]) => key === 'persist:repo-sort')?.[1]
  if (typeof entry !== 'object' || entry === null || !('repoSort' in entry)) {
    return undefined
  }
  return typeof entry.repoSort === 'string' ? entry.repoSort : undefined
}

async function openSortSubmenu(): Promise<HTMLElement> {
  const more = document.querySelector<HTMLButtonElement>(
    '[data-scm-pane-id="repositories"] button[aria-label="More actions"]'
  )
  if (!more) {
    throw new Error('Missing Repositories pane menu')
  }
  fireEvent.pointerDown(more, { button: 0, pointerType: 'mouse' })
  fireEvent.click(more)
  const trigger = await screen.findByRole('menuitem', { name: /Sort By/ })
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'ArrowRight' })
  return waitFor(() => {
    const submenu = document.querySelector('[data-slot="dropdown-menu-sub-content"]')
    if (!(submenu instanceof HTMLElement)) {
      throw new Error('Sort submenu did not open')
    }
    return submenu
  })
}

describe('Repositories pane sorting', () => {
  it('switches sort order from the title menu, keeps root first and hierarchy, and remembers the choice', async () => {
    render(<SortPane />)
    expect(displayed()).toEqual({
      names: ['zz-root', 'gamma', 'beta', 'child', 'delta'],
      depths: ['0', '0', '0', '1', '0']
    })

    await openSortSubmenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Name' }))
    await waitFor(() =>
      expect(displayed()).toEqual({
        names: ['zz-root', 'beta', 'child', 'delta', 'gamma'],
        depths: ['0', '0', '1', '0', '0']
      })
    )
    expect(storedSort()).toBe('name')

    await openSortSubmenu()
    const nameChoice = screen.getByRole('menuitemradio', { name: 'Name' })
    expect(nameChoice.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Path' }))
    await waitFor(() =>
      expect(displayed()).toEqual({
        names: ['zz-root', 'delta', 'beta', 'child', 'gamma'],
        depths: ['0', '0', '0', '1', '0']
      })
    )
    expect(storedSort()).toBe('path')

    cleanup()
    render(<SortPane />)
    expect(displayed().names).toEqual(['zz-root', 'delta', 'beta', 'child', 'gamma'])
    await openSortSubmenu()
    expect(screen.getByRole('menuitemradio', { name: 'Path' }).getAttribute('aria-checked')).toBe(
      'true'
    )
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Discovery Time' }))
    await waitFor(() =>
      expect(displayed()).toEqual({
        names: ['zz-root', 'gamma', 'beta', 'child', 'delta'],
        depths: ['0', '0', '0', '1', '0']
      })
    )
    expect(storedSort()).toBe('discovery')
  })

  it('checks for a root .git marker on an old-capability host and shows the upgrade notice', async () => {
    const folder = {
      folderRepo: { id: 'folder-repo', path: '/folder', connectionId: null },
      folderWorktree: { id: 'folder-wt' },
      folderPath: '/folder',
      executionHostId: 'local',
      target: { kind: 'environment' as const, environmentId: 'env-old' },
      directSsh: false
    }
    const model = {
      repos: [],
      scopeKey: 'folder:root',
      folder,
      nestedSupport: 'ready' as const,
      rootRepoSupported: false,
      scan: {
        result: null,
        settingsVerified: false,
        loading: false,
        scanning: false,
        scanProgress: null,
        stopped: false,
        error: null,
        rescan: () => {},
        rescanVersion: 0,
        cancelScan: () => {},
        updateRepoBranch: () => {}
      },
      disconnected: false,
      refreshSettings: null
    }
    function NoticePane(): React.JSX.Element {
      const spec = useRepositoriesPaneSpec({
        // @ts-expect-error -- the notice path only reads the folder, capability and scan fields.
        model,
        refreshRepo: async () => {}
      })
      return (
        <div data-test-height={420}>
          <TooltipProvider>
            <ScmPaneStack
              layoutKey="ws:root-notice"
              panes={[{ ...spec, children: spec.children }]}
            />
          </TooltipProvider>
        </div>
      )
    }
    render(<NoticePane />)
    expect(
      await screen.findByText('Update Orca on PVE Old to show the repository at the folder root.')
    ).toBeTruthy()
    expect(noticeMock.pathExists).toHaveBeenCalledWith(
      {
        target: folder.target,
        worktreeId: 'folder-wt',
        worktreePath: '/folder'
      },
      '/folder/.git'
    )
  })
})
