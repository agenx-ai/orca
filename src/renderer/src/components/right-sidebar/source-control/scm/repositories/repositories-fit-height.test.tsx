// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ScmPaneStack } from '../panes/scm-pane-stack'
import type { ScmRepo } from '../repos/scm-repo-types'
import type { ScmRepositoriesModel } from '../repos/use-scm-repositories'
import { useRepositoriesPaneSpec } from './repositories-pane-spec'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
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
vi.mock('@/lib/source-control/scm-view/scm-view-store', () => ({
  selectScmPersistKey: () => 'ws:fit-height'
}))
vi.mock('./submodule-actions-menu', () => ({
  useSubmoduleTasks: () => ({})
}))

function makeRepo(index: number): ScmRepo {
  const name = `repo-${index}`
  return {
    key: `local::nested:${name}`,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: `nested:${name}`,
    worktreePath: `/folder/${name}`,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name,
    pathLabel: name,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: index,
    supportsHostedReview: false,
    nested: { relativePath: name, displayName: name, depth: 1, branch: 'main' },
    initialBranch: 'main'
  }
}

function makeModel(rowCount: number): ScmRepositoriesModel {
  return {
    repos: Array.from({ length: rowCount }, (_, index) => makeRepo(index)),
    scopeKey: 'folder:root',
    folder: null,
    nestedSupport: 'none',
    rootRepoSupported: true,
    scan: null,
    disconnected: false,
    refreshSettings: null
  }
}

function FitHeightPane({ rows }: { rows: number }): React.JSX.Element {
  const spec = useRepositoriesPaneSpec({ model: makeModel(rows), refreshRepo: async () => {} })
  return (
    <div data-test-height={480}>
      <TooltipProvider>
        <ScmPaneStack layoutKey="ws:fit-height" panes={[{ ...spec, children: <div>rows</div> }]} />
      </TooltipProvider>
    </div>
  )
}

function pane(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-scm-pane-id="repositories"]')
  if (!element) {
    throw new Error('Missing Repositories pane')
  }
  return element
}

async function toggleFitHeight(): Promise<void> {
  const more = pane().querySelector<HTMLButtonElement>('button[aria-haspopup]')
  if (!more) {
    throw new Error('Missing pane menu trigger')
  }
  fireEvent.pointerDown(more, { button: 0, pointerType: 'mouse' })
  fireEvent.click(
    await screen.findByRole('menuitemcheckbox', { name: 'Fit Height to Repositories' })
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
        return host ? Number(host.getAttribute('data-test-height')) : 480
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

describe('Repositories pane Fit Height menu', () => {
  it('ties the title menu visible row limit to the actual locked and unlocked pane height', async () => {
    const shortList = render(<FitHeightPane rows={4} />)
    // Four rows are fewer than the default 10 visible rows: the pane locks to header + 4 × 22.
    expect(pane().style.height).toBe('110px')
    shortList.unmount()

    render(<FitHeightPane rows={12} />)
    expect(pane().style.height).toBe('242px')
    expect(pane().style.minHeight).toBe('')

    await toggleFitHeight()
    expect(pane().style.height).toBe('')
    expect(pane().style.flexGrow).toBe('20')
    expect(Number.parseFloat(pane().style.minHeight)).toBeGreaterThan(0)

    await toggleFitHeight()
    expect(pane().style.height).toBe('242px')
    expect(pane().style.minHeight).toBe('')
  })
})
