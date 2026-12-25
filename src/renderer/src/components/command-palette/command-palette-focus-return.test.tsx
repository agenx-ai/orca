// @vitest-environment happy-dom

import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import {
  consumeBrowserFocusRequest,
  ORCA_BROWSER_FOCUS_REQUEST_EVENT,
  type BrowserFocusRequestDetail
} from '@/components/browser-pane/host-guest/input/browser-focus'
import CommandPalette from './CommandPalette'
import { useCommandPaletteShortcut } from './use-command-palette-shortcut'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback?: string) => fallback ?? _key
}))

vi.mock('./command-palette-commands', () => ({
  listCommandPaletteCommands: () => [],
  runCommandPaletteCommand: () => {}
}))

vi.mock('@/components/ui/command', async () => {
  const React = await import('react')
  type DialogProps = {
    open?: boolean
    onOpenAutoFocus?: (event: { preventDefault: () => void }) => void
    children?: React.ReactNode
  }
  const CommandDialog = ({ open, onOpenAutoFocus, children }: DialogProps) => {
    const focusHandlerRef = React.useRef(onOpenAutoFocus)
    focusHandlerRef.current = onOpenAutoFocus
    React.useEffect(() => {
      if (open) {
        focusHandlerRef.current?.({ preventDefault: () => {} })
      }
    }, [open])
    return open ? React.createElement('div', { 'data-testid': 'palette-dialog' }, children) : null
  }
  const CommandInput = React.forwardRef(function CommandInput(
    props: { value?: string },
    ref: React.ForwardedRef<HTMLInputElement>
  ) {
    return React.createElement('input', { ref, value: props.value ?? '', readOnly: true })
  })
  const PassThrough = ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children)
  return {
    CommandDialog,
    CommandInput,
    CommandList: PassThrough,
    CommandEmpty: PassThrough,
    CommandGroup: PassThrough,
    CommandItem: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('button', { type: 'button' }, children)
  }
})

const initialAppState = useAppStore.getInitialState()
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
let openCommandPaletteListener: ((source: { browserPageId?: string }) => void) | null = null

function Host(): React.JSX.Element {
  useCommandPaletteShortcut()
  return <CommandPalette />
}

function paletteKeyEvent(): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    key: 'P',
    code: 'KeyP',
    ctrlKey: shortcutPlatform !== 'darwin',
    metaKey: shortcutPlatform === 'darwin',
    shiftKey: true,
    bubbles: true,
    cancelable: true
  })
}

function focusedTerminalTextarea(): HTMLTextAreaElement {
  const host = document.createElement('div')
  host.className = 'xterm'
  const textarea = document.createElement('textarea')
  textarea.className = 'xterm-helper-textarea'
  host.appendChild(textarea)
  document.body.appendChild(host)
  textarea.focus()
  return textarea
}

beforeEach(() => {
  useAppStore.setState(initialAppState, true)
  openCommandPaletteListener = null
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      ui: {
        onOpenCommandPalette: (callback: (source: { browserPageId?: string }) => void) => {
          openCommandPaletteListener = callback
          return () => {
            if (openCommandPaletteListener === callback) {
              openCommandPaletteListener = null
            }
          }
        }
      }
    }
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialAppState, true)
  document.body.replaceChildren()
  if (originalApiDescriptor) {
    Object.defineProperty(window, 'api', originalApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
  vi.restoreAllMocks()
})

describe('command palette focus return by focus surface', () => {
  it('restores the focused terminal textarea after closing the held palette', () => {
    render(<Host />)
    const textarea = focusedTerminalTextarea()
    expect(document.activeElement).toBe(textarea)

    act(() => {
      textarea.dispatchEvent(paletteKeyEvent())
    })
    expect(useAppStore.getState().activeModal).toBe('command-palette')
    expect(document.activeElement).not.toBe(textarea)

    for (let index = 0; index < 3; index += 1) {
      act(() => {
        textarea.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'P',
            code: 'KeyP',
            ctrlKey: shortcutPlatform !== 'darwin',
            metaKey: shortcutPlatform === 'darwin',
            shiftKey: true,
            repeat: true,
            bubbles: true,
            cancelable: true
          })
        )
      })
    }
    expect(useAppStore.getState().activeModal).toBe('command-palette')

    act(() => {
      useAppStore.getState().closeModal()
    })
    expect(useAppStore.getState().activeModal).toBe('none')
    expect(document.activeElement).toBe(textarea)
  })

  it('closes the palette on the same shortcut and restores the workbench focus', async () => {
    render(<Host />)
    const origin = document.createElement('button')
    origin.textContent = 'workbench origin'
    document.body.appendChild(origin)
    origin.focus()
    expect(document.activeElement).toBe(origin)

    const openEvent = paletteKeyEvent()
    act(() => {
      origin.dispatchEvent(openEvent)
    })
    expect(openEvent.defaultPrevented).toBe(true)
    expect(useAppStore.getState().activeModal).toBe('command-palette')
    const paletteInput = document.querySelector('input')
    if (!(paletteInput instanceof HTMLInputElement)) {
      throw new Error('palette input did not mount')
    }
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(paletteInput)
    })

    const closeEvent = paletteKeyEvent()
    act(() => {
      paletteInput.dispatchEvent(closeEvent)
    })
    expect(closeEvent.defaultPrevented).toBe(true)
    expect(useAppStore.getState().activeModal).toBe('none')
    expect(document.activeElement).toBe(origin)
  })

  it('restores the focused floating panel textarea after closing', () => {
    render(<Host />)
    const panel = document.createElement('div')
    panel.setAttribute('data-floating-terminal-panel', '')
    panel.innerHTML = '<div class="xterm"><textarea class="xterm-helper-textarea"></textarea></div>'
    document.body.appendChild(panel)
    const textarea = panel.querySelector('textarea')
    if (!textarea) {
      throw new Error('missing terminal textarea')
    }
    textarea.focus()

    act(() => {
      textarea.dispatchEvent(paletteKeyEvent())
    })
    expect(useAppStore.getState().activeModal).toBe('command-palette')

    act(() => {
      useAppStore.getState().closeModal()
    })
    expect(document.activeElement).toBe(textarea)
  })

  it('returns browser focus to the sourced page after a guest-page palette closes', () => {
    render(<Host />)
    const webview = document.createElement('webview')
    webview.setAttribute('tabindex', '-1')
    document.body.appendChild(webview)
    webview.focus()
    expect(document.activeElement).toBe(webview)

    const browserFocusEvents: BrowserFocusRequestDetail[] = []
    const onBrowserFocus = (event: Event): void => {
      if (event instanceof CustomEvent) {
        browserFocusEvents.push(event.detail)
      }
    }
    window.addEventListener(ORCA_BROWSER_FOCUS_REQUEST_EVENT, onBrowserFocus)
    try {
      if (!openCommandPaletteListener) {
        throw new Error('useCommandPaletteShortcut did not subscribe to ui:openCommandPalette')
      }
      act(() => {
        openCommandPaletteListener?.({ browserPageId: 'page-guest-1' })
      })
      expect(useAppStore.getState().activeModal).toBe('command-palette')
      expect(useAppStore.getState().modalData).toEqual({ browserPageId: 'page-guest-1' })

      act(() => {
        useAppStore.getState().closeModal()
      })
      expect(useAppStore.getState().activeModal).toBe('none')
      expect(browserFocusEvents).toEqual([{ pageId: 'page-guest-1', target: 'webview' }])
      expect(consumeBrowserFocusRequest('page-guest-1')).toBe('webview')
      expect(consumeBrowserFocusRequest('page-main-1')).toBeNull()
    } finally {
      window.removeEventListener(ORCA_BROWSER_FOCUS_REQUEST_EVENT, onBrowserFocus)
      consumeBrowserFocusRequest('page-guest-1')
    }
  })
})
