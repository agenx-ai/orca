// @vitest-environment happy-dom

import { createRef, useEffect, useRef } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PaneManager } from '@/lib/pane-manager/pane-manager'
import type { ManagedPane } from '@/lib/pane-manager/pane-manager-types'
import type { PaneCwdMap } from '@/components/terminal-pane/layout/split/resolve-split-cwd'
import type { MacOptionAsAlt } from './terminal-option-shortcut-policy'
import type { SearchState } from './terminal-keyboard-shortcut-matching'
import { useAppStore } from '@/store/index'
import { useCommandPaletteShortcut } from '@/components/command-palette/use-command-palette-shortcut'
import { openKittyPane } from '@/components/terminal-pane/input/terminal-pane-input-test-harness'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import { useTerminalKeyboardShortcuts } from './terminal-keyboard-hook'

const initialAppState = useAppStore.getInitialState()
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
const disposers: (() => void)[] = []

const noop = (): void => {}
const noopBoolean = (_value: boolean): void => {}
const noopPane = (_pane: ManagedPane): void => {}
const noopPaneId = (_paneId: number): void => {}
const noopPaneIdNullable = (_paneId: number | null): void => {}
const noopSearchText = (_text: string): void => {}
const noopSetSearchOpen: React.Dispatch<React.SetStateAction<boolean>> = () => {}

function TerminalKeyboardHost({
  tabId,
  worktreeId,
  scopeRef,
  managerRef
}: {
  tabId: string
  worktreeId: string
  scopeRef: React.RefObject<HTMLDivElement | null>
  managerRef: React.RefObject<PaneManager | null>
}): React.JSX.Element {
  const activeModal = useAppStore((state) => state.activeModal)
  const paletteInputRef = useRef<HTMLInputElement>(null)
  const paneTransportsRef = useRef(new Map())
  const panePtyBindingsRef = useRef(new Map())
  const paneCwdRef = useRef<PaneCwdMap>(new Map())
  const expandedPaneIdRef = useRef<number | null>(null)
  const searchOpenRef = useRef(false)
  const searchStateRef = useRef<SearchState>({ query: '', caseSensitive: false, regex: false })
  const macOptionAsAltRef = useRef<MacOptionAsAlt>('false')

  useTerminalKeyboardShortcuts({
    tabId,
    worktreeId,
    isActive: true,
    keyboardScopeRef: scopeRef,
    managerRef,
    paneTransportsRef,
    panePtyBindingsRef,
    paneCwdRef,
    fallbackCwd: '/',
    expandedPaneIdRef,
    setExpandedPane: noopPaneIdNullable,
    restoreExpandedLayout: noop,
    refreshPaneSizes: noopBoolean,
    persistLayoutSnapshot: noop,
    toggleExpandPane: noopPaneId,
    setSearchOpen: noopSetSearchOpen,
    focusSearchInput: noop,
    onSearchSelectedText: noopSearchText,
    onRequestClosePane: noopPaneId,
    onClearPaneScrollback: noopPane,
    onSetTitle: noopPaneId,
    onClearPaneTitle: noopPaneId,
    searchOpenRef,
    searchStateRef,
    macOptionAsAltRef,
    keybindings: {},
    terminalShortcutPolicy: 'orca-first'
  })
  useCommandPaletteShortcut()

  useEffect(() => {
    if (activeModal === 'command-palette') {
      paletteInputRef.current?.focus()
    }
  }, [activeModal])

  return (
    <>
      <div ref={scopeRef} data-testid="terminal-scope" />
      {activeModal === 'command-palette' ? (
        <input ref={paletteInputRef} data-testid="palette-input" aria-label="palette" />
      ) : null}
    </>
  )
}

function paletteEvent(repeat: boolean): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    key: 'P',
    code: 'KeyP',
    ctrlKey: shortcutPlatform !== 'darwin',
    metaKey: shortcutPlatform === 'darwin',
    shiftKey: true,
    repeat,
    bubbles: true,
    cancelable: true
  })
}

beforeEach(() => {
  useAppStore.setState(initialAppState, true)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      ui: {
        onOpenCommandPalette: () => () => {}
      }
    }
  })
})

afterEach(() => {
  cleanup()
  for (const dispose of disposers.splice(0)) {
    dispose()
  }
  useAppStore.setState(initialAppState, true)
  document.body.replaceChildren()
  if (originalApiDescriptor) {
    Object.defineProperty(window, 'api', originalApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
  vi.restoreAllMocks()
})

describe('terminal keyboard hook command palette hold', () => {
  it('opens the palette once from normal terminal focus and never sends held keys to the PTY', async () => {
    const { sent, textarea, terminal } = await openKittyPane()
    disposers.push(() => terminal.dispose())
    const pane: ManagedPane = Object.assign(Object.create(null), {
      id: 1,
      leafId: 'leaf-1',
      terminal
    })
    const manager: PaneManager = Object.assign(Object.create(null), {
      getActivePane: () => pane,
      getPanes: () => [pane],
      setActivePane: () => {}
    })
    const managerRef = createRef<PaneManager | null>()
    managerRef.current = manager
    const scopeRef = createRef<HTMLDivElement>()
    const view = render(
      <TerminalKeyboardHost
        tabId="tab-1"
        worktreeId="wt-1"
        scopeRef={scopeRef}
        managerRef={managerRef}
      />
    )
    const scope = view.getByTestId('terminal-scope')
    const terminalElement = terminal.element
    if (!terminalElement) {
      throw new Error('missing xterm element')
    }
    scope.appendChild(terminalElement)
    terminal.focus()
    textarea.focus()

    const first = paletteEvent(false)
    act(() => {
      textarea.dispatchEvent(first)
    })
    expect(first.defaultPrevented).toBe(true)
    expect(useAppStore.getState().activeModal).toBe('command-palette')
    expect(sent).toEqual([])

    expect(document.activeElement).toBe(view.getByTestId('palette-input'))
    for (let index = 0; index < 3; index += 1) {
      const repeat = paletteEvent(true)
      act(() => {
        ;(document.activeElement ?? textarea).dispatchEvent(repeat)
      })
    }

    expect(useAppStore.getState().activeModal).toBe('command-palette')
    expect(sent).toEqual([])
    expect(textarea.value).toBe('')
  })
})
