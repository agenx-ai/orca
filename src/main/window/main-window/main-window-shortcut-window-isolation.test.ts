import { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MainWindowFocusLifecycle } from './main-window-focus-lifecycle'
import { installMainWindowShortcutRouting } from './main-window-shortcut-routing'
import { forwardGuestShortcutInput } from '../../browser/guest-lifecycle/input/shortcuts/browser-guest-shortcut-dispatch'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeWebContents extends EventEmitter {
    send = vi.fn()
  }
  class FakeBrowserWindow extends EventEmitter {
    webContents = new FakeWebContents()
  }
  return { app: { isPackaged: true }, BrowserWindow: FakeBrowserWindow }
})

const originalPlatform = process.platform
const disposers: (() => void)[] = []

beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  for (const dispose of disposers.splice(0)) {
    dispose()
  }
  vi.restoreAllMocks()
})

function makeFocus(): MainWindowFocusLifecycle {
  return {
    dispose: () => {},
    isFloatingPanelFocused: () => false,
    isFloatingTerminalInputFocused: () => false,
    isMarkdownEditorFocused: () => false,
    isRendererProcessGone: () => false,
    isShortcutRecorderFocused: () => false,
    isTerminalInputFocused: () => false,
    notifySystemResume: () => {}
  }
}

function installWindow() {
  const window = new BrowserWindow()
  const focus = makeFocus()
  installMainWindowShortcutRouting({ focus, mainWindow: window, nativeSettings: null })
  disposers.push(() => focus.dispose())
  return { window, send: vi.mocked(window.webContents.send) }
}

function keyInput(key: string, code: string, shift: boolean, isAutoRepeat: boolean) {
  return {
    type: 'keyDown' as const,
    key,
    code,
    meta: false,
    control: true,
    alt: false,
    shift,
    isAutoRepeat
  }
}

function emitKey(
  window: BrowserWindow,
  key: string,
  code: string,
  shift: boolean,
  repeats = 0
): void {
  const inputs = [
    keyInput(key, code, shift, false),
    ...Array.from({ length: repeats }, () => keyInput(key, code, shift, true))
  ]
  for (const input of inputs) {
    const preventDefault = vi.fn()
    const event: Electron.Event = Object.assign(Object.create(null), { preventDefault })
    window.webContents.emit('before-input-event', event, input)
    expect(preventDefault).toHaveBeenCalledTimes(1)
  }
}

function renderer(): { contents: Electron.WebContents; send: ReturnType<typeof vi.fn> } {
  const send = vi.fn()
  const contents: Electron.WebContents = Object.assign(Object.create(null), { send })
  return { contents, send }
}

function guestEvent(preventDefault: ReturnType<typeof vi.fn>): Electron.Event {
  return Object.assign(Object.create(null), { preventDefault })
}

describe('main window shortcut routing stays with its window', () => {
  it('sends command palette and quick open actions only to the window that received the chord', () => {
    const main = installWindow()
    const child = installWindow()

    emitKey(child.window, 'P', 'KeyP', true, 3)
    emitKey(child.window, 'P', 'KeyP', false, 2)

    expect(child.send.mock.calls).toEqual([['ui:openCommandPalette', {}], ['ui:toggleQuickOpen']])
    expect(main.send).not.toHaveBeenCalled()

    emitKey(main.window, 'P', 'KeyP', true)
    emitKey(main.window, 'P', 'KeyP', false)
    expect(main.send.mock.calls).toEqual([['ui:openCommandPalette', {}], ['ui:toggleQuickOpen']])
    expect(child.send.mock.calls).toEqual([['ui:openCommandPalette', {}], ['ui:toggleQuickOpen']])
  })

  it('routes browser page chords and focus handoff to the owning page renderer only', () => {
    const mainRenderer = renderer()
    const childRenderer = renderer()
    const resolveRenderer = (browserTabId: string): Electron.WebContents | null => {
      if (browserTabId === 'child-page') {
        return childRenderer.contents
      }
      if (browserTabId === 'main-page') {
        return mainRenderer.contents
      }
      return null
    }

    const press = (
      browserTabId: string,
      input: { key: string; code: string; shift: boolean }
    ): void => {
      const preventDefault = vi.fn()
      const handled = forwardGuestShortcutInput(
        {
          browserTabId,
          resolveRenderer,
          forwardBrowserPageZoom: () => {}
        },
        guestEvent(preventDefault),
        {
          type: 'keyDown',
          meta: false,
          control: true,
          alt: false,
          ...input
        }
      )
      expect(handled).toBe(true)
      expect(preventDefault).toHaveBeenCalledTimes(1)
    }

    press('child-page', { key: 'L', code: 'KeyL', shift: false })
    press('child-page', { key: 'W', code: 'KeyW', shift: false })
    expect(childRenderer.send.mock.calls).toEqual([
      ['ui:focusBrowserAddressBar', { browserPageId: 'child-page' }],
      ['ui:closeActiveTab', { sourceId: 'child-page' }]
    ])
    expect(mainRenderer.send).not.toHaveBeenCalled()

    press('main-page', { key: 'L', code: 'KeyL', shift: false })
    expect(mainRenderer.send.mock.calls).toEqual([
      ['ui:focusBrowserAddressBar', { browserPageId: 'main-page' }]
    ])
    expect(childRenderer.send.mock.calls).toHaveLength(2)
  })
})
