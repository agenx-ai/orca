// @vitest-environment happy-dom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { installAppKeyboardRouter } from '@/lib/keyboard/app-keyboard-router'
import { useFileSearchStepShortcuts } from './use-file-search-step-shortcuts'

const { navigateMock } = vi.hoisted(() => ({
  navigateMock: vi.fn(() => true)
}))

vi.mock('./file-search-match-navigation', () => ({
  navigateActiveFileSearchMatch: navigateMock
}))

const initialAppState = useAppStore.getInitialState()
const roots: Root[] = []

function Host(): null {
  useFileSearchStepShortcuts()
  return null
}

function dispatchF4(target: EventTarget, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'F4',
    code: 'F4',
    shiftKey,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(event)
  return event
}

describe('useFileSearchStepShortcuts', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    useAppStore.setState(initialAppState, true)
    navigateMock.mockClear()
    installAppKeyboardRouter(window)
  })

  afterEach(async () => {
    while (roots.length > 0) {
      const root = roots.pop()
      await act(async () => {
        root?.unmount()
      })
    }
    document.body.innerHTML = ''
    useAppStore.setState(initialAppState, true)
    vi.unstubAllGlobals()
  })

  it('yields F4 and Shift+F4 to Monaco when a visible references peek is open in the target editor', async () => {
    const editor = document.createElement('div')
    editor.className = 'monaco-editor'
    const editorInput = document.createElement('textarea')
    editorInput.className = 'inputarea'
    const peekWidget = document.createElement('div')
    peekWidget.className = 'peekview-widget reference-zone-widget'
    const peekEditor = document.createElement('div')
    peekEditor.className = 'monaco-editor'
    const peekInput = document.createElement('textarea')
    peekWidget.appendChild(peekEditor)
    peekEditor.appendChild(peekInput)
    editor.appendChild(editorInput)
    editor.appendChild(peekWidget)
    document.body.appendChild(editor)

    const root = createRoot(document.createElement('div'))
    roots.push(root)
    await act(async () => {
      root.render(createElement(Host))
    })

    const outerEvent = dispatchF4(editorInput, false)
    const innerEvent = dispatchF4(peekInput, true)
    expect(outerEvent.defaultPrevented).toBe(false)
    expect(innerEvent.defaultPrevented).toBe(false)
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('handles F4 and Shift+F4 in a Monaco editor when no visible references peek is present', async () => {
    const editor = document.createElement('div')
    editor.className = 'monaco-editor'
    const editorInput = document.createElement('textarea')
    const hiddenPeek = document.createElement('div')
    hiddenPeek.className = 'peekview-widget reference-zone-widget'
    hiddenPeek.style.display = 'none'
    editor.appendChild(editorInput)
    editor.appendChild(hiddenPeek)
    document.body.appendChild(editor)

    const root = createRoot(document.createElement('div'))
    roots.push(root)
    await act(async () => {
      root.render(createElement(Host))
    })

    const nextEvent = dispatchF4(editorInput, false)
    const prevEvent = dispatchF4(editorInput, true)
    expect(nextEvent.defaultPrevented).toBe(true)
    expect(prevEvent.defaultPrevented).toBe(true)
    expect(navigateMock).toHaveBeenNthCalledWith(1, 1)
    expect(navigateMock).toHaveBeenNthCalledWith(2, -1)
  })

  it('honors rebound next and previous result shortcuts instead of F4', async () => {
    const root = createRoot(document.createElement('div'))
    roots.push(root)
    await act(async () => {
      root.render(createElement(Host))
    })
    act(() => {
      useAppStore.setState({
        keybindings: {
          'search.nextResult': ['Mod+Alt+N'],
          'search.previousResult': ['Mod+Alt+P']
        }
      })
    })
    const target = document.body

    const defaultNext = dispatchF4(target, false)
    const defaultPrev = dispatchF4(target, true)
    expect(defaultNext.defaultPrevented).toBe(false)
    expect(defaultPrev.defaultPrevented).toBe(false)
    expect(navigateMock).not.toHaveBeenCalled()

    const nextEvent = new KeyboardEvent('keydown', {
      key: 'n',
      code: 'KeyN',
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true
    })
    target.dispatchEvent(nextEvent)
    const prevEvent = new KeyboardEvent('keydown', {
      key: 'p',
      code: 'KeyP',
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true
    })
    target.dispatchEvent(prevEvent)
    expect(nextEvent.defaultPrevented).toBe(true)
    expect(prevEvent.defaultPrevented).toBe(true)
    expect(navigateMock).toHaveBeenNthCalledWith(1, 1)
    expect(navigateMock).toHaveBeenNthCalledWith(2, -1)
  })

  it('keeps F4 for search results when the visible peek is the diagnostics widget', async () => {
    const editor = document.createElement('div')
    editor.className = 'monaco-editor'
    const editorInput = document.createElement('textarea')
    const diagnosticPeek = document.createElement('div')
    diagnosticPeek.className = 'peekview-widget'
    editor.appendChild(editorInput)
    editor.appendChild(diagnosticPeek)
    document.body.appendChild(editor)

    const root = createRoot(document.createElement('div'))
    roots.push(root)
    await act(async () => {
      root.render(createElement(Host))
    })

    const nextEvent = dispatchF4(editorInput, false)
    expect(nextEvent.defaultPrevented).toBe(true)
    expect(navigateMock).toHaveBeenCalledWith(1)
  })
})
