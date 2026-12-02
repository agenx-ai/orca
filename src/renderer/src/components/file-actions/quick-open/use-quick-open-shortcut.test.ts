// @vitest-environment happy-dom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { openQuickOpenFromShortcut, useQuickOpenShortcut } from './use-quick-open-shortcut'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'

const initialAppState = useAppStore.getInitialState()
const roots: Root[] = []

function Host(): null {
  useQuickOpenShortcut()
  return null
}

function dispatchQuickOpenChord(target: EventTarget = window): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'p',
    code: 'KeyP',
    ctrlKey: shortcutPlatform !== 'darwin',
    metaKey: shortcutPlatform === 'darwin',
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(event)
  return event
}

describe('useQuickOpenShortcut', () => {
  beforeEach(() => {
    useAppStore.setState(initialAppState, true)
  })

  afterEach(async () => {
    for (const root of roots) {
      await act(async () => {
        root.unmount()
      })
    }
    roots.length = 0
    useAppStore.setState(initialAppState, true)
  })

  it('opens Quick Open on Ctrl+P/Cmd+P keydown in a folder workspace', async () => {
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: 'folder:ws-folder-1',
      activeModal: 'none'
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(createElement(Host))
    })

    const event = dispatchQuickOpenChord()
    expect(event.defaultPrevented).toBe(true)
    expect(useAppStore.getState().activeModal).toBe('quick-open')
  })

  it('does not open Quick Open when there is no active worktree or in settings view', () => {
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: null,
      activeModal: 'none'
    })
    expect(openQuickOpenFromShortcut()).toBe(false)
    expect(useAppStore.getState().activeModal).toBe('none')

    useAppStore.setState({
      activeView: 'settings',
      activeWorktreeId: 'folder:ws-folder-1',
      activeModal: 'none'
    })
    expect(openQuickOpenFromShortcut()).toBe(false)
    expect(useAppStore.getState().activeModal).toBe('none')
  })

  it('skips keydown events already handled by main-process routing', async () => {
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: 'folder:ws-folder-1',
      activeModal: 'none'
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(createElement(Host))
    })

    const event = new KeyboardEvent('keydown', {
      key: 'p',
      code: 'KeyP',
      ctrlKey: shortcutPlatform !== 'darwin',
      metaKey: shortcutPlatform === 'darwin',
      bubbles: true,
      cancelable: true
    })
    event.preventDefault()
    window.dispatchEvent(event)
    expect(useAppStore.getState().activeModal).toBe('none')
  })

  it('does not replace another open dialog, but switches from command-palette (#13)', async () => {
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: 'folder:ws-folder-1',
      activeModal: 'create-worktree'
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(createElement(Host))
    })

    const blockedEvent = dispatchQuickOpenChord()
    expect(blockedEvent.defaultPrevented).toBe(false)
    expect(useAppStore.getState().activeModal).toBe('create-worktree')

    useAppStore.setState({ activeModal: 'command-palette' })
    const switchEvent = dispatchQuickOpenChord()
    expect(switchEvent.defaultPrevented).toBe(true)
    expect(useAppStore.getState().activeModal).toBe('quick-open')
  })
})
