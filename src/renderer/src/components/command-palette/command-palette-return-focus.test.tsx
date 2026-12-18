// @vitest-environment happy-dom
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import {
  ORCA_BROWSER_FOCUS_REQUEST_EVENT,
  consumeBrowserFocusRequest
} from '@/components/browser-pane/host-guest/input/browser-focus'
import CommandPalette from './CommandPalette'

type SurfaceCase = {
  name: string
  state: Partial<AppState>
  originTestId: string
  renderOrigin: () => ReactNode
}

const SURFACES: SurfaceCase[] = [
  {
    name: 'editor',
    state: {
      activeWorktreeId: 'wt-1',
      activeTabType: 'editor',
      activeFileId: 'file-1'
    },
    originTestId: 'editor-origin',
    renderOrigin: () => (
      <div className="monaco-editor">
        <textarea data-testid="editor-origin" />
      </div>
    )
  },
  {
    name: 'terminal',
    state: {
      activeWorktreeId: 'wt-1',
      activeTabType: 'terminal',
      activeTabId: 'term-tab-1',
      activeTabIdByWorktree: { 'wt-1': 'term-tab-1' },
      terminalLayoutsByTabId: {}
    },
    originTestId: 'terminal-origin',
    renderOrigin: () => (
      <div data-terminal-tab-id="term-tab-1">
        <textarea className="xterm-helper-textarea" data-testid="terminal-origin" />
      </div>
    )
  },
  {
    name: 'browser address bar',
    state: {
      activeWorktreeId: 'wt-1',
      activeTabType: 'browser',
      activeBrowserTabId: 'browser-tab-1',
      browserTabsByWorktree: {}
    },
    originTestId: 'browser-origin',
    renderOrigin: () => (
      <div data-orca-browser-address-bar="true">
        <input data-testid="browser-origin" />
      </div>
    )
  }
]

let runWindowShortcutAction: ReturnType<typeof vi.fn>
const extraCleanups: (() => void)[] = []

beforeEach(() => {
  runWindowShortcutAction = vi.fn()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { ui: { runWindowShortcutAction } }
  })
  useAppStore.setState({
    activeModal: 'none',
    modalData: {},
    keybindings: {},
    activeWorktreeId: 'wt-1',
    activeTabType: 'terminal',
    browserTabsByWorktree: {},
    activeTabIdByWorktree: {},
    terminalLayoutsByTabId: {}
  })
})

afterEach(() => {
  cleanup()
  for (const cleanupExtra of extraCleanups.splice(0)) {
    cleanupExtra()
  }
  useAppStore.setState(useAppStore.getInitialState(), true)
  Reflect.deleteProperty(window, 'api')
  localStorage.clear()
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

async function openPalette(surface: SurfaceCase): Promise<{
  origin: HTMLElement
  input: HTMLElement
}> {
  useAppStore.setState({
    ...surface.state,
    activeModal: 'none',
    modalData: {}
  })
  render(
    <>
      {surface.renderOrigin()}
      <CommandPalette />
    </>
  )
  const origin = screen.getByTestId(surface.originTestId)
  act(() => {
    origin.focus()
  })
  expect(document.activeElement).toBe(origin)

  act(() => {
    useAppStore.setState({ activeModal: 'command-palette', modalData: {} })
  })
  const input = await screen.findByPlaceholderText('Type the name of a command to run.')
  await vi.waitFor(() => {
    expect(document.activeElement).toBe(input)
  })
  return { origin, input }
}

describe.each(SURFACES)(
  'CommandPalette return focus from $name',
  ({ name, state, originTestId, renderOrigin }) => {
    const surface: SurfaceCase = { name, state, originTestId, renderOrigin }

    it('restores the origin element before running the chosen command', async () => {
      const { origin } = await openPalette(surface)
      const events: string[] = []
      let activeElementAtRun: Element | null = null
      origin.addEventListener('focus', () => {
        events.push('focus-origin')
      })
      runWindowShortcutAction.mockImplementation(() => {
        activeElementAtRun = document.activeElement
        events.push('run-command')
      })

      fireEvent.click(screen.getByText('Open settings'))

      await vi.waitFor(() => {
        expect(runWindowShortcutAction).toHaveBeenCalledWith('app.settings')
      })
      expect(events).toEqual(['focus-origin', 'run-command'])
      expect(activeElementAtRun).toBe(origin)
      expect(document.activeElement).toBe(origin)
      expect(useAppStore.getState().activeModal).toBe('none')
    })

    it('restores the origin element when Escape closes the palette', async () => {
      const { origin, input } = await openPalette(surface)
      const events: string[] = []
      origin.addEventListener('focus', () => {
        events.push('focus-origin')
      })

      fireEvent.keyDown(input, { key: 'Escape' })

      await vi.waitFor(() => {
        expect(useAppStore.getState().activeModal).toBe('none')
      })
      await vi.waitFor(() => {
        expect(document.activeElement).toBe(origin)
      })
      expect(events).toEqual(['focus-origin'])
      expect(runWindowShortcutAction).not.toHaveBeenCalled()
    })
  }
)

describe('CommandPalette effective keybinding display', () => {
  it('shows a customized keybinding on the command row instead of the default', async () => {
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      activeTabType: 'terminal',
      activeModal: 'command-palette',
      modalData: {},
      keybindings: { 'app.settings': ['Mod+Alt+K'] },
      browserTabsByWorktree: {},
      activeTabIdByWorktree: {},
      terminalLayoutsByTabId: {}
    })
    render(<CommandPalette />)
    const settingsLabel = await screen.findByText('Open settings')
    const row = settingsLabel.closest('[data-slot="command-item"]')
    if (!row) {
      throw new Error('missing command row')
    }
    expect(row.textContent).toContain('Ctrl+Alt+K')
  })
})

describe('CommandPalette return focus from browser webview', () => {
  it('requests browser page focus before running the chosen command', async () => {
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      activeTabType: 'browser',
      activeBrowserTabId: 'browser-tab-1',
      browserTabsByWorktree: {},
      activeModal: 'none',
      modalData: {}
    })
    const webview = document.createElement('webview')
    webview.setAttribute('data-testid', 'browser-webview-origin')
    webview.tabIndex = -1
    document.body.appendChild(webview)
    render(<CommandPalette />)
    act(() => {
      webview.focus()
    })
    expect(document.activeElement).toBe(webview)

    act(() => {
      useAppStore.setState({
        activeModal: 'command-palette',
        modalData: { browserPageId: 'page-1' }
      })
    })
    const input = await screen.findByPlaceholderText('Type the name of a command to run.')
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(input)
    })

    const events: string[] = []
    let requestDetail: unknown = null
    const onFocusRequest = (event: Event): void => {
      events.push('focus-request')
      if (event instanceof CustomEvent) {
        requestDetail = event.detail
      }
    }
    window.addEventListener(ORCA_BROWSER_FOCUS_REQUEST_EVENT, onFocusRequest)
    extraCleanups.push(() => {
      window.removeEventListener(ORCA_BROWSER_FOCUS_REQUEST_EVENT, onFocusRequest)
      consumeBrowserFocusRequest('page-1')
    })
    runWindowShortcutAction.mockImplementation(() => {
      events.push('run-command')
    })

    fireEvent.click(screen.getByText('Open settings'))

    await vi.waitFor(() => {
      expect(runWindowShortcutAction).toHaveBeenCalledWith('app.settings')
    })
    expect(requestDetail).toEqual({ pageId: 'page-1', target: 'webview' })
    expect(consumeBrowserFocusRequest('page-1')).toBe('webview')
    expect(events).toEqual(['focus-request', 'run-command'])
  })
})
