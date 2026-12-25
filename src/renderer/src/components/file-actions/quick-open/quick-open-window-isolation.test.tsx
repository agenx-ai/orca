// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import type { JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import type { OpenFile } from '@/store/slices/editor/types/open-file'

const mocks = vi.hoisted(() => ({
  quickOpenResults: vi.fn(),
  workspaceSymbols: vi.fn(),
  openQuickOpenFile: vi.fn(),
  activeWorktree: vi.fn()
}))

vi.mock('@/components/file-actions/quick-open/use-quick-open-file-results', () => ({
  useQuickOpenFileResults: (...args: unknown[]) => mocks.quickOpenResults(...args)
}))
vi.mock('@/components/file-actions/quick-open/use-quick-open-workspace-symbols', () => ({
  useQuickOpenWorkspaceSymbols: (...args: unknown[]) => mocks.workspaceSymbols(...args),
  openWorkspaceSymbolHit: vi.fn()
}))
vi.mock('@/components/file-actions/quick-open/use-quick-open-interaction', () => {
  const interaction = {
    opening: false,
    invalidate: () => {},
    begin: () => ({
      isCurrent: () => true,
      assertCurrent: () => {},
      finish: () => {}
    })
  }
  return { useQuickOpenInteraction: () => interaction }
})
vi.mock('@/components/file-actions/quick-open/quick-open-file-navigation', () => ({
  openQuickOpenFile: (...args: unknown[]) => mocks.openQuickOpenFile(...args)
}))
vi.mock('@/store/workspaces/selection/use-selected-worktree', () => ({
  useActiveWorktree: () => mocks.activeWorktree()
}))
vi.mock('@/components/icons/FileTypeIcon', () => ({
  FileTypeIcon: () => null
}))
vi.mock('@/components/file-actions/file-path-cursor-tooltip', () => ({
  FilePathCursorTooltip: ({ children }: { children?: JSX.Element | JSX.Element[] }) => children,
  splitTrailingSegment: (path: string) => {
    const slash = path.lastIndexOf('/')
    return slash === -1
      ? { directory: '', filename: path }
      : { directory: path.slice(0, slash), filename: path.slice(slash + 1) }
  }
}))

function makeFile(id: string, filePath: string, worktreeId: string): OpenFile {
  return {
    id,
    filePath,
    relativePath: filePath.split('/').pop() ?? filePath,
    worktreeId,
    language: 'typescript',
    isDirty: false,
    mode: 'edit'
  }
}

function quickOpenResult(items: { path: string; score: number }[]) {
  return {
    parsedTarget: { pathQuery: '' },
    effectiveTarget: { pathQuery: '' },
    directPath: {
      relativeMatchPath: null,
      absoluteStat: null,
      absoluteDisplayPath: null,
      matchedLiteralAbsolute: false,
      matchedLiteralRelative: false,
      pending: false,
      pendingLiteralRelative: false,
      resolvePendingLiteralRelative: () =>
        Promise.resolve({ relativeMatchPath: null, matchedLiteralRelative: false })
    },
    absoluteQuery: false,
    display: {
      items,
      ranked: items,
      isShowingRetainedList: false,
      showLoading: false
    },
    isSelectionStale: false,
    loading: false,
    loadError: null,
    truncated: false,
    recentError: null
  }
}

function MainWindowProbe(): JSX.Element {
  const activeModal = useAppStore((state) => state.activeModal)
  const activeTabType = useAppStore((state) => state.activeTabType)
  const activeFileId = useAppStore((state) => state.activeFileId)
  const openFileCount = useAppStore((state) => state.openFiles.length)
  const activeWorktreeId = useAppStore((state) => state.activeWorktreeId)
  return (
    <output data-testid="main-window-probe">
      {`${activeModal}|${activeTabType}|${activeFileId}|${openFileCount}|${activeWorktreeId ?? ''}`}
    </output>
  )
}

async function loadChildGraph() {
  vi.resetModules()
  const childReact = await import('react')
  const childReactDom = await import('react-dom/client')
  const childStoreModule = await import('@/store/index')
  const childQuickOpenModule = await import('./QuickOpen')
  const childShortcutModule = await import('./use-quick-open-shortcut')
  return {
    React: childReact,
    createRoot: childReactDom.createRoot,
    store: childStoreModule.useAppStore,
    QuickOpen: childQuickOpenModule.default,
    useQuickOpenShortcut: childShortcutModule.useQuickOpenShortcut
  }
}

function createOrigin(): HTMLTextAreaElement {
  const container = document.createElement('div')
  container.className = 'monaco-editor'
  const textarea = document.createElement('textarea')
  textarea.setAttribute('data-testid', 'child-origin')
  container.appendChild(textarea)
  document.body.appendChild(container)
  return textarea
}

function quickOpenKeyEvent(): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    key: 'p',
    code: 'KeyP',
    ctrlKey: shortcutPlatform !== 'darwin',
    metaKey: shortcutPlatform === 'darwin',
    shiftKey: false,
    bubbles: true,
    cancelable: true
  })
}

const initialMainState = useAppStore.getInitialState()
const mainFile = makeFile('main-file', '/main-repo/main.ts', 'wt-main')
const childFile = makeFile('child-file', '/child-repo/child.ts', 'wt-child')
const cleanups: (() => void)[] = []

beforeEach(() => {
  useAppStore.setState(initialMainState, true)
  mocks.quickOpenResults.mockReset()
  mocks.workspaceSymbols.mockReset()
  mocks.openQuickOpenFile.mockReset()
  mocks.activeWorktree.mockReset()
  mocks.quickOpenResults.mockReturnValue(quickOpenResult([{ path: 'src/alpha.ts', score: 10 }]))
  mocks.workspaceSymbols.mockReturnValue({
    symbols: [],
    loading: false,
    error: null,
    runtimeEnvironmentId: null
  })
  mocks.activeWorktree.mockReturnValue({ id: 'wt-child', path: '/child-repo' })
})

afterEach(() => {
  cleanup()
  for (const dispose of cleanups.splice(0)) {
    dispose()
  }
  useAppStore.setState(initialMainState, true)
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

function setupMainWindow(): string {
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: 'wt-main',
    activeTabType: 'editor',
    activeFileId: 'main-file',
    openFiles: [mainFile],
    activeModal: 'none',
    modalData: {}
  })
  render(<MainWindowProbe />)
  const probe = screen.getByTestId('main-window-probe').textContent ?? ''
  expect(probe).toBe('none|editor|main-file|1|wt-main')
  return probe
}

async function openChildQuickOpen() {
  const child = await loadChildGraph()
  child.store.setState({
    activeView: 'terminal',
    activeWorktreeId: 'wt-child',
    activeTabType: 'editor',
    activeFileId: 'child-file',
    openFiles: [childFile],
    activeModal: 'none',
    modalData: {}
  })
  const origin = createOrigin()
  function ChildHost(): null {
    child.useQuickOpenShortcut()
    return null
  }
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = child.createRoot(container)
  cleanups.push(() => {
    root.unmount()
    container.remove()
  })
  await child.React.act(async () => {
    root.render(
      child.React.createElement(
        child.React.Fragment,
        null,
        child.React.createElement(ChildHost),
        child.React.createElement(child.QuickOpen)
      )
    )
  })
  origin.focus()
  expect(document.activeElement).toBe(origin)
  const openEvent = quickOpenKeyEvent()
  await child.React.act(async () => {
    origin.dispatchEvent(openEvent)
  })
  expect(openEvent.defaultPrevented).toBe(true)
  expect(child.store.getState().activeModal).toBe('quick-open')
  const input = await screen.findByRole('combobox')
  await vi.waitFor(() => {
    expect(document.activeElement).toBe(input)
  })
  await child.React.act(async () => {})
  return { child, origin, input }
}

describe('Quick Open changes state only inside the child window', () => {
  it('opens the selected child file in the child store without changing the main window', async () => {
    const mainProbe = setupMainWindow()
    const { child } = await openChildQuickOpen()
    mocks.openQuickOpenFile.mockImplementation(async () => {
      const nextFile = makeFile('child-opened-file', '/child-repo/alpha.ts', 'wt-child')
      child.store.setState((state) => ({
        activeTabType: 'editor',
        activeWorktreeId: 'wt-child',
        activeFileId: nextFile.id,
        openFiles: [...state.openFiles, nextFile]
      }))
    })

    const alpha = await screen.findByText('alpha.ts')
    await child.React.act(async () => {
      alpha.click()
    })
    await vi.waitFor(() => {
      expect(mocks.openQuickOpenFile).toHaveBeenCalledTimes(1)
    })

    expect(mocks.openQuickOpenFile).toHaveBeenCalledWith(
      'src/alpha.ts',
      'wt-child',
      '/child-repo',
      { pathQuery: '' },
      '',
      expect.any(Function),
      { allowDirectAbsolute: false }
    )
    await vi.waitFor(() => {
      expect(child.store.getState().activeModal).toBe('none')
    })
    expect(child.store.getState().activeFileId).toBe('child-opened-file')
    expect(child.store.getState().activeTabType).toBe('editor')
    expect(child.store.getState().openFiles.map((file) => file.id)).toEqual([
      'child-file',
      'child-opened-file'
    ])
    expect(child.store.getState().activeWorktreeId).toBe('wt-child')

    expect(useAppStore.getState().activeModal).toBe('none')
    expect(useAppStore.getState().activeFileId).toBe('main-file')
    expect(useAppStore.getState().openFiles.map((file) => file.id)).toEqual(['main-file'])
    expect(useAppStore.getState().activeWorktreeId).toBe('wt-main')
    expect(screen.getByTestId('main-window-probe').textContent).toBe(mainProbe)
  })

  it('restores the child origin focus when the child Quick Open closes', async () => {
    const mainProbe = setupMainWindow()
    const { child, origin, input } = await openChildQuickOpen()

    await child.React.act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          bubbles: true,
          cancelable: true
        })
      )
    })
    await vi.waitFor(() => {
      expect(child.store.getState().activeModal).toBe('none')
    })
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(origin)
    })

    expect(useAppStore.getState().activeModal).toBe('none')
    expect(useAppStore.getState().activeFileId).toBe('main-file')
    expect(useAppStore.getState().openFiles.map((file) => file.id)).toEqual(['main-file'])
    expect(screen.getByTestId('main-window-probe').textContent).toBe(mainProbe)
  })

  it('hands the child return focus and query to the child command palette from >', async () => {
    const mainProbe = setupMainWindow()
    const { child, origin, input } = await openChildQuickOpen()

    await child.React.act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      if (!valueSetter) {
        throw new Error('missing input value setter')
      }
      valueSetter.call(input, '>child query')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await vi.waitFor(() => {
      expect(child.store.getState().activeModal).toBe('command-palette')
    })

    expect(child.store.getState().modalData).toEqual({
      query: '>child query',
      returnFocusElement: origin
    })
    expect(useAppStore.getState().activeModal).toBe('none')
    expect(useAppStore.getState().modalData).toEqual({})
    expect(useAppStore.getState().activeFileId).toBe('main-file')
    expect(screen.getByTestId('main-window-probe').textContent).toBe(mainProbe)
  })
})
