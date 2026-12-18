// @vitest-environment happy-dom

import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import { useCommandPaletteShortcut } from './use-command-palette-shortcut'

const initialAppState = useAppStore.getInitialState()
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
let openCommandPaletteListener: ((source: { browserPageId?: string }) => void) | null = null

function Host(): null {
  useCommandPaletteShortcut()
  return null
}

function paletteKeyEvent(options: { repeat?: boolean } = {}): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    key: 'P',
    code: 'KeyP',
    ctrlKey: shortcutPlatform !== 'darwin',
    metaKey: shortcutPlatform === 'darwin',
    shiftKey: true,
    repeat: options.repeat === true,
    bubbles: true,
    cancelable: true
  })
}

function createTerminalTextarea(insideFloatingPanel = false): HTMLTextAreaElement {
  const host = document.createElement('div')
  if (insideFloatingPanel) {
    host.setAttribute('data-floating-terminal-panel', '')
  } else {
    host.className = 'xterm'
  }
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

describe('useCommandPaletteShortcut hold behavior', () => {
  it('opens the palette once from terminal focus and ignores held repeat keydowns', () => {
    render(<Host />)
    const textarea = createTerminalTextarea()

    const first = paletteKeyEvent()
    act(() => {
      textarea.dispatchEvent(first)
    })
    expect(first.defaultPrevented).toBe(true)
    expect(useAppStore.getState().activeModal).toBe('command-palette')

    for (let index = 0; index < 4; index += 1) {
      const repeat = paletteKeyEvent({ repeat: true })
      act(() => {
        textarea.dispatchEvent(repeat)
      })
    }

    expect(useAppStore.getState().activeModal).toBe('command-palette')
    expect(textarea.value).toBe('')
  })

  it('opens once from floating terminal focus and ignores held repeat keydowns', () => {
    render(<Host />)
    const textarea = createTerminalTextarea(true)

    const first = paletteKeyEvent()
    act(() => {
      textarea.dispatchEvent(first)
    })
    expect(first.defaultPrevented).toBe(true)
    expect(useAppStore.getState().activeModal).toBe('command-palette')

    for (let index = 0; index < 4; index += 1) {
      const repeat = paletteKeyEvent({ repeat: true })
      act(() => {
        textarea.dispatchEvent(repeat)
      })
    }

    expect(useAppStore.getState().activeModal).toBe('command-palette')
    expect(textarea.value).toBe('')
  })

  it('toggles closed on a later non-repeat press after a held press opened it', () => {
    render(<Host />)
    const textarea = createTerminalTextarea()

    act(() => {
      textarea.dispatchEvent(paletteKeyEvent())
    })
    expect(useAppStore.getState().activeModal).toBe('command-palette')

    act(() => {
      textarea.dispatchEvent(paletteKeyEvent({ repeat: true }))
    })
    expect(useAppStore.getState().activeModal).toBe('command-palette')

    act(() => {
      textarea.dispatchEvent(paletteKeyEvent())
    })
    expect(useAppStore.getState().activeModal).toBe('none')
  })

  it('records the browser page source from main and keeps the palette open across repeats', () => {
    render(<Host />)
    if (!openCommandPaletteListener) {
      throw new Error('useCommandPaletteShortcut did not subscribe to ui:openCommandPalette')
    }

    act(() => {
      openCommandPaletteListener?.({ browserPageId: 'page-guest-7' })
    })
    expect(useAppStore.getState().activeModal).toBe('command-palette')
    expect(useAppStore.getState().modalData).toEqual({ browserPageId: 'page-guest-7' })

    const textarea = createTerminalTextarea()
    for (let index = 0; index < 3; index += 1) {
      act(() => {
        textarea.dispatchEvent(paletteKeyEvent({ repeat: true }))
      })
    }
    expect(useAppStore.getState().activeModal).toBe('command-palette')
    expect(useAppStore.getState().modalData).toEqual({ browserPageId: 'page-guest-7' })
  })
})
