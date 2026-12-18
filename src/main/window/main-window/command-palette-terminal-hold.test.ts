import { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MainWindowFocusLifecycle } from './main-window-focus-lifecycle'
import { installMainWindowShortcutRouting } from './main-window-shortcut-routing'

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

function makeFocus(overrides: Partial<MainWindowFocusLifecycle> = {}): MainWindowFocusLifecycle {
  return {
    dispose: () => {},
    isFloatingPanelFocused: () => false,
    isFloatingTerminalInputFocused: () => false,
    isMarkdownEditorFocused: () => false,
    isRendererProcessGone: () => false,
    isShortcutRecorderFocused: () => false,
    isTerminalInputFocused: () => false,
    notifySystemResume: () => {},
    ...overrides
  }
}

function installWindow(focus: Partial<MainWindowFocusLifecycle>): BrowserWindow {
  const mainWindow = new BrowserWindow()
  const lifecycle = makeFocus(focus)
  installMainWindowShortcutRouting({ focus: lifecycle, mainWindow, nativeSettings: null })
  disposers.push(() => lifecycle.dispose())
  return mainWindow
}

function keyInput(isAutoRepeat: boolean): {
  type: 'keyDown'
  key: string
  code: string
  meta: boolean
  control: boolean
  alt: boolean
  shift: boolean
  isAutoRepeat: boolean
} {
  return {
    type: 'keyDown',
    key: 'P',
    code: 'KeyP',
    // beforeEach forces win32, whose palette modifier is Control.
    meta: false,
    control: true,
    alt: false,
    shift: true,
    isAutoRepeat
  }
}

function pressHeldPaletteChord(mainWindow: BrowserWindow): ReturnType<typeof vi.fn> {
  const preventDefault = vi.fn()
  for (const isAutoRepeat of [false, true, true, true]) {
    const event: Electron.Event = Object.assign(Object.create(null), { preventDefault })
    mainWindow.webContents.emit('before-input-event', event, keyInput(isAutoRepeat))
  }
  expect(preventDefault).toHaveBeenCalledTimes(4)
  return preventDefault
}

describe('main window command palette hold from terminal focus', () => {
  it.each([
    {
      name: 'normal terminal focus',
      focus: { isTerminalInputFocused: () => true }
    },
    {
      name: 'floating terminal focus',
      focus: { isFloatingTerminalInputFocused: () => true, isFloatingPanelFocused: () => true }
    }
  ])('routes one palette open and consumes repeats in $name', ({ focus }) => {
    const mainWindow = installWindow(focus)
    pressHeldPaletteChord(mainWindow)

    const send = vi.mocked(mainWindow.webContents.send)
    expect(send.mock.calls).toEqual([
      ['ui:terminalShortcutCaptured', { actionId: 'app.commandPalette' }],
      ['ui:openCommandPalette', {}]
    ])
  })

  it('does not toggle or forward other actions on palette repeat events', () => {
    const mainWindow = installWindow({ isTerminalInputFocused: () => true })
    for (const isAutoRepeat of [false, true, true]) {
      const preventDefault = vi.fn()
      const event: Electron.Event = Object.assign(Object.create(null), { preventDefault })
      mainWindow.webContents.emit('before-input-event', event, keyInput(isAutoRepeat))
    }
    const send = vi.mocked(mainWindow.webContents.send)
    expect(send.mock.calls.filter(([channel]) => channel === 'ui:openCommandPalette')).toEqual([
      ['ui:openCommandPalette', {}]
    ])
    expect(send.mock.calls.some(([channel]) => channel === 'terminal:zoom')).toBe(false)
    expect(send.mock.calls.some(([channel]) => channel === 'ui:toggleFloatingTerminal')).toBe(false)
  })
})
