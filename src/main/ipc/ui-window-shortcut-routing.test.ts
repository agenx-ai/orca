import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, WebContents } from 'electron'
import { getDefaultSettings, getDefaultUIState } from '../../shared/orca-profiles/constants'
import type { Store } from '../persistence/loading-store/store'

const mocks = vi.hoisted(
  (): {
    handlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>
    onListeners: Map<string, ((event: unknown, ...args: unknown[]) => void)[]>
  } => ({
    handlers: new Map(),
    onListeners: new Map()
  })
)

vi.mock('electron', () => ({
  app: { on: vi.fn(), removeListener: vi.fn() },
  BrowserWindow: { getFocusedWindow: () => null },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      mocks.handlers.set(channel, handler)
    },
    removeHandler: (channel: string) => {
      mocks.handlers.delete(channel)
    },
    on: (channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
      const listeners = mocks.onListeners.get(channel) ?? []
      listeners.push(listener)
      mocks.onListeners.set(channel, listeners)
    },
    removeListener: (channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
      const listeners = mocks.onListeners.get(channel) ?? []
      mocks.onListeners.set(
        channel,
        listeners.filter((candidate) => candidate !== listener)
      )
    },
    removeAllListeners: (channel: string) => {
      mocks.onListeners.delete(channel)
    }
  },
  screen: {
    getAllDisplays: () => [],
    getDisplayMatching: () => undefined
  }
}))

vi.mock('../menu/app-menu-rebuild-scheduler', () => ({
  scheduleRebuildAppMenu: () => {}
}))

import { registerAppWindow, resetAppWindowRegistryForTests } from '../window/app-window-registry'
import { registerUIHandlers } from './ui'

type FakeContents = {
  contents: WebContents
  sent: unknown[][]
}

let nextContentsId = 700

function makeContents(): FakeContents {
  const emitter = new EventEmitter()
  const sent: unknown[][] = []
  const id = nextContentsId++
  const contents: WebContents = Object.assign(Object.create(null), {
    id,
    isDestroyed: () => false,
    getType: () => 'window',
    getURL: () => 'file:///orca/index.html',
    send: (channel: string, ...args: unknown[]) => {
      sent.push([channel, ...args])
    },
    on: (event: string, listener: (...args: unknown[]) => void) => {
      emitter.on(event, listener)
      return contents
    },
    once: (event: string, listener: (...args: unknown[]) => void) => {
      emitter.once(event, listener)
      return contents
    },
    off: (event: string, listener: (...args: unknown[]) => void) => {
      emitter.off(event, listener)
      return contents
    },
    emit: (event: string, ...args: unknown[]) => emitter.emit(event, ...args)
  })
  return { contents, sent }
}

function makeWindow(contents: FakeContents): BrowserWindow {
  const emitter = new EventEmitter()
  const window: BrowserWindow = Object.assign(Object.create(null), {
    webContents: contents.contents,
    isDestroyed: () => false,
    isFocused: () => false,
    on: (event: string, listener: (...args: unknown[]) => void) => {
      emitter.on(event, listener)
      return window
    },
    once: (event: string, listener: (...args: unknown[]) => void) => {
      emitter.once(event, listener)
      return window
    },
    off: (event: string, listener: (...args: unknown[]) => void) => {
      emitter.off(event, listener)
      return window
    }
  })
  return window
}

function makeStore(): Store {
  const settings = getDefaultSettings('/tmp')
  let ui = getDefaultUIState()
  return Object.assign(Object.create(null), {
    getSettings: () => settings,
    getUI: () => ({
      ...ui,
      collapsedGroups: [...ui.collapsedGroups]
    }),
    updateUI: (updates: Partial<typeof ui>) => {
      ui = { ...ui, ...updates }
    },
    onUIChanged: () => () => {},
    recordFeatureInteraction: vi.fn()
  })
}

function invokeRunWindowShortcutAction(sender: WebContents, actionId: string): void {
  for (const listener of mocks.onListeners.get('ui:runWindowShortcutAction') ?? []) {
    listener({ sender }, actionId)
  }
}

beforeEach(() => {
  mocks.handlers.clear()
  mocks.onListeners.clear()
  resetAppWindowRegistryForTests()
})

afterEach(() => {
  resetAppWindowRegistryForTests()
  vi.restoreAllMocks()
})

describe('ui:runWindowShortcutAction routes to the sender window', () => {
  it('runs window actions in the child sender window without touching the main window', () => {
    const windowUIStore = Object.assign(Object.create(null), {
      get: () => undefined,
      seed: (_key: string, ui: unknown) => ui,
      update: () => {}
    })
    registerUIHandlers(makeStore(), { windowUIStore })

    const mainContents = makeContents()
    const childContents = makeContents()
    registerAppWindow(makeWindow(mainContents), {
      kind: 'main',
      restore: 'none',
      windowKey: 'main'
    })
    registerAppWindow(makeWindow(childContents), {
      kind: 'workspace',
      restore: 'none',
      windowKey: 'child-window'
    })

    invokeRunWindowShortcutAction(childContents.contents, 'app.settings')
    invokeRunWindowShortcutAction(childContents.contents, 'worktree.quickOpen')
    expect(childContents.sent).toEqual([['ui:openSettings'], ['ui:toggleQuickOpen']])
    expect(mainContents.sent).toEqual([])

    invokeRunWindowShortcutAction(mainContents.contents, 'app.settings')
    expect(mainContents.sent).toEqual([['ui:openSettings']])
    expect(childContents.sent).toEqual([['ui:openSettings'], ['ui:toggleQuickOpen']])
  })

  it('ignores unregistered senders and unknown actions', () => {
    const windowUIStore = Object.assign(Object.create(null), {
      get: () => undefined,
      seed: (_key: string, ui: unknown) => ui,
      update: () => {}
    })
    registerUIHandlers(makeStore(), { windowUIStore })

    const mainContents = makeContents()
    const strangerContents = makeContents()
    registerAppWindow(makeWindow(mainContents), {
      kind: 'main',
      restore: 'none',
      windowKey: 'main'
    })

    invokeRunWindowShortcutAction(strangerContents.contents, 'app.settings')
    invokeRunWindowShortcutAction(mainContents.contents, 'unknown.action')
    expect(strangerContents.sent).toEqual([])
    expect(mainContents.sent).toEqual([])
  })
})
