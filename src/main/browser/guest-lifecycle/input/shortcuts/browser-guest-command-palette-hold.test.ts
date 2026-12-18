import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setupGuestShortcutForwarding } from './browser-guest-shortcut-forwarding'

const mod = process.platform === 'darwin'

type ForwardedKey = {
  type: 'keyDown' | 'keyUp'
  key: string
  code: string
  meta: boolean
  control: boolean
  alt: boolean
  shift: boolean
  isAutoRepeat?: boolean
}

function keyInput(overrides: Partial<ForwardedKey> = {}): ForwardedKey {
  return {
    type: 'keyDown',
    key: 'P',
    code: 'KeyP',
    meta: mod,
    control: !mod,
    alt: false,
    shift: true,
    isAutoRepeat: false,
    ...overrides
  }
}

type FakeGuest = {
  emitter: EventEmitter
  guest: Electron.WebContents
}

function makeGuest(): FakeGuest {
  const emitter = new EventEmitter()
  const guest: Electron.WebContents = Object.assign(Object.create(null), {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      emitter.on(event, listener)
      return guest
    },
    off: (event: string, listener: (...args: unknown[]) => void) => {
      emitter.off(event, listener)
      return guest
    }
  })
  return { emitter, guest }
}

function makeRenderer(): { renderer: Electron.WebContents; send: ReturnType<typeof vi.fn> } {
  const send = vi.fn()
  const renderer: Electron.WebContents = Object.assign(Object.create(null), { send })
  return { renderer, send }
}

const disposers: (() => void)[] = []

afterEach(() => {
  for (const dispose of disposers.splice(0)) {
    dispose()
  }
  vi.restoreAllMocks()
})

describe('browser guest command palette hold', () => {
  it('opens the palette once for a held Mod+Shift+P and consumes every repeat without page input', () => {
    const { emitter, guest } = makeGuest()
    const { renderer, send } = makeRenderer()
    disposers.push(
      setupGuestShortcutForwarding({
        browserTabId: 'page-guest-1',
        guest,
        resolveRenderer: () => renderer
      })
    )

    const prevented: boolean[] = []
    const emit = (isAutoRepeat: boolean): void => {
      const preventDefault = vi.fn(() => prevented.push(true))
      const event: Electron.Event = Object.assign(Object.create(null), { preventDefault })
      emitter.emit('before-input-event', event, keyInput({ isAutoRepeat }))
      expect(preventDefault).toHaveBeenCalledTimes(1)
    }

    emit(false)
    emit(true)
    emit(true)
    emit(true)

    expect(prevented).toEqual([true, true, true, true])
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('ui:openCommandPalette', { browserPageId: 'page-guest-1' })
  })

  it('forwards a browser guest Mod+L chord to the address bar without opening the palette', () => {
    const { emitter, guest } = makeGuest()
    const { renderer, send } = makeRenderer()
    disposers.push(
      setupGuestShortcutForwarding({
        browserTabId: 'page-other-1',
        guest,
        resolveRenderer: () => renderer
      })
    )

    const preventDefault = vi.fn()
    const event: Electron.Event = Object.assign(Object.create(null), { preventDefault })
    emitter.emit(
      'before-input-event',
      event,
      keyInput({ key: 'L', code: 'KeyL', shift: false, isAutoRepeat: false })
    )

    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('ui:focusBrowserAddressBar', {
      browserPageId: 'page-other-1'
    })
  })
})
