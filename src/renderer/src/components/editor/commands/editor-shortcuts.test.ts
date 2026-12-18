// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KeybindingOverrides } from '../../../../../shared/keybindings/types'
import { keybindingMatchesAction } from '../../../../../shared/keybindings/matching'
import {
  installMonacoDiffGoToSymbolShortcut,
  installMonacoGoToSymbolShortcut
} from './editor-shortcuts'

const toastInfoMock = vi.hoisted(() => vi.fn())

vi.mock('sonner', () => ({
  toast: { info: toastInfoMock }
}))

const storeState: { keybindings: KeybindingOverrides } = vi.hoisted(() => ({
  keybindings: {}
}))

const platformState: { current: NodeJS.Platform } = vi.hoisted(() => ({
  current: 'linux'
}))

vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => storeState
  }
}))

vi.mock('@/lib/keyboard/shortcut-platform', () => ({
  getShortcutPlatform: () => platformState.current
}))

function createSideEditor(supported = true) {
  const container = document.createElement('div')
  const run = vi.fn()
  const editor = {
    getContainerDomNode: () => container,
    getAction: (id: string) =>
      id === 'editor.action.quickOutline' ? { run, isSupported: () => supported } : null
  }
  return { container, run, editor }
}

function createDiffEditor() {
  const original = createSideEditor()
  const modified = createSideEditor()
  const disposeListeners: (() => void)[] = []
  const diffEditor = {
    getOriginalEditor: () => original.editor,
    getModifiedEditor: () => modified.editor,
    onDidDispose: (listener: () => void) => {
      disposeListeners.push(listener)
    }
  }
  const dispose = (): void => {
    for (const listener of disposeListeners) {
      listener()
    }
  }
  return { original, modified, diffEditor, dispose }
}

function dispatchChord(
  target: HTMLElement,
  init: { key: string; code: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    ...init,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(event)
  return event
}

describe('installMonacoDiffGoToSymbolShortcut', () => {
  beforeEach(() => {
    storeState.keybindings = {}
    platformState.current = 'linux'
    toastInfoMock.mockReset()
  })

  it('runs quickOutline on the focused side for both original and modified diff editors', () => {
    const { original, modified, diffEditor } = createDiffEditor()
    installMonacoDiffGoToSymbolShortcut(diffEditor)

    const originalEvent = dispatchChord(original.container, {
      key: 'O',
      code: 'KeyO',
      ctrlKey: true,
      shiftKey: true
    })
    expect(originalEvent.defaultPrevented).toBe(true)
    expect(original.run).toHaveBeenCalledTimes(1)
    expect(modified.run).not.toHaveBeenCalled()

    const modifiedEvent = dispatchChord(modified.container, {
      key: 'O',
      code: 'KeyO',
      ctrlKey: true,
      shiftKey: true
    })
    expect(modifiedEvent.defaultPrevented).toBe(true)
    expect(modified.run).toHaveBeenCalledTimes(1)
    expect(original.run).toHaveBeenCalledTimes(1)
  })

  it('honors remapped editor.goToSymbol bindings on the original side and cleans up on dispose', () => {
    storeState.keybindings = { 'editor.goToSymbol': ['Mod+Shift+L'] }
    platformState.current = 'darwin'
    const { original, modified, diffEditor, dispose } = createDiffEditor()
    installMonacoDiffGoToSymbolShortcut(diffEditor)

    const defaultEvent = dispatchChord(original.container, {
      key: 'O',
      code: 'KeyO',
      metaKey: true,
      shiftKey: true
    })
    expect(defaultEvent.defaultPrevented).toBe(false)
    expect(original.run).not.toHaveBeenCalled()

    const remappedEvent = dispatchChord(original.container, {
      key: 'L',
      code: 'KeyL',
      metaKey: true,
      shiftKey: true
    })
    expect(remappedEvent.defaultPrevented).toBe(true)
    expect(original.run).toHaveBeenCalledTimes(1)

    dispose()
    dispatchChord(original.container, { key: 'L', code: 'KeyL', metaKey: true, shiftKey: true })
    dispatchChord(modified.container, { key: 'L', code: 'KeyL', metaKey: true, shiftKey: true })
    expect(original.run).toHaveBeenCalledTimes(1)
    expect(modified.run).not.toHaveBeenCalled()
  })
})

describe('installMonacoGoToSymbolShortcut', () => {
  beforeEach(() => {
    storeState.keybindings = {}
    platformState.current = 'linux'
    toastInfoMock.mockReset()
  })

  function installConflictTabAction() {
    const tabAction = vi.fn()
    const listener = (event: KeyboardEvent): void => {
      if (
        !event.defaultPrevented &&
        keybindingMatchesAction(
          'tab.openMarkdown',
          event,
          platformState.current,
          storeState.keybindings
        )
      ) {
        tabAction()
        event.preventDefault()
      }
    }
    window.addEventListener('keydown', listener)
    return { tabAction, dispose: () => window.removeEventListener('keydown', listener) }
  }

  it('consumes a normal editor chord before the conflicting tab action runs', () => {
    const { container, run, editor } = createSideEditor(true)
    const conflict = installConflictTabAction()
    const dispose = installMonacoGoToSymbolShortcut(editor)
    document.body.appendChild(container)

    const event = dispatchChord(container, {
      key: 'O',
      code: 'KeyO',
      ctrlKey: true,
      shiftKey: true
    })
    expect(event.defaultPrevented).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
    expect(conflict.tabAction).not.toHaveBeenCalled()
    expect(toastInfoMock).not.toHaveBeenCalled()

    dispose()
    conflict.dispose()
    container.remove()
  })

  it('shows a notice without symbols and still blocks the conflicting tab action', () => {
    const { container, run, editor } = createSideEditor(false)
    const conflict = installConflictTabAction()
    const dispose = installMonacoGoToSymbolShortcut(editor)
    document.body.appendChild(container)

    const event = dispatchChord(container, {
      key: 'O',
      code: 'KeyO',
      ctrlKey: true,
      shiftKey: true
    })
    expect(event.defaultPrevented).toBe(true)
    expect(run).not.toHaveBeenCalled()
    expect(toastInfoMock).toHaveBeenCalledWith('No symbols are available for this file.')
    expect(conflict.tabAction).not.toHaveBeenCalled()

    dispose()
    conflict.dispose()
    container.remove()
  })
})
