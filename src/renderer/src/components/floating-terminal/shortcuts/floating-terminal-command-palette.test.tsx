// @vitest-environment happy-dom

import { useEffect, useRef } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import { useCommandPaletteShortcut } from '@/components/command-palette/use-command-palette-shortcut'
import { openKittyPane } from '@/components/terminal-pane/input/terminal-pane-input-test-harness'
import { floatingTerminalCreateActions } from '@/components/floating-terminal/workspace/use-floating-terminal-create-actions'
import { useFloatingTerminalPanelShortcuts } from './use-floating-terminal-panel-shortcuts'

const initialAppState = useAppStore.getInitialState()
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
const disposers: (() => void)[] = []

function FloatingHost({
  onOpenChange,
  toggleMaximized
}: {
  onOpenChange: (open: boolean) => void
  toggleMaximized: () => void
}): React.JSX.Element {
  const panelRef = useRef<HTMLDivElement>(null)
  const { handleShortcutSurfaceKeyDown } = useFloatingTerminalPanelShortcuts({
    activeTabId: 'tab-floating-1',
    activeTabContentType: 'terminal',
    panelRef,
    toggleMaximized,
    open: true,
    onOpenChange
  })
  const activeModal = useAppStore((state) => state.activeModal)
  const paletteInputRef = useRef<HTMLInputElement>(null)
  useCommandPaletteShortcut()
  useEffect(() => {
    if (activeModal === 'command-palette') {
      paletteInputRef.current?.focus()
    }
  }, [activeModal])
  return (
    <>
      <div
        ref={panelRef}
        data-floating-terminal-panel=""
        data-testid="floating-panel"
        onKeyDownCapture={handleShortcutSurfaceKeyDown}
      />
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

describe('floating terminal command palette hold', () => {
  it('opens the palette once from floating terminal focus and consumes repeats without input', async () => {
    const createTerminal = vi
      .spyOn(floatingTerminalCreateActions, 'createFloatingTerminalTab')
      .mockImplementation(() => {})
    const createBrowser = vi
      .spyOn(floatingTerminalCreateActions, 'createFloatingBrowserTab')
      .mockImplementation(() => {})
    const createMarkdown = vi
      .spyOn(floatingTerminalCreateActions, 'createFloatingMarkdownTab')
      .mockImplementation(() => {})
    const onOpenChange = vi.fn()
    const toggleMaximized = vi.fn()
    const view = render(
      <FloatingHost onOpenChange={onOpenChange} toggleMaximized={toggleMaximized} />
    )
    const panel = view.getByTestId('floating-panel')
    const { sent, textarea, terminal } = await openKittyPane()
    disposers.push(() => terminal.dispose())
    const terminalElement = terminal.element
    if (!terminalElement) {
      throw new Error('missing xterm element')
    }
    panel.appendChild(terminalElement)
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
    expect(createTerminal).not.toHaveBeenCalled()
    expect(createBrowser).not.toHaveBeenCalled()
    expect(createMarkdown).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(toggleMaximized).not.toHaveBeenCalled()
  })
})
