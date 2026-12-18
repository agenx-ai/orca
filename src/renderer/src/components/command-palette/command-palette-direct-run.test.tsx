// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import {
  registerActiveTextEditor,
  type ActiveTextEditor
} from '@/components/editor/monaco/active-text-editor-registry'
import { registerTerminalCommandTarget } from '@/components/terminal-pane/input/keyboard/terminal-command-targets'
import { keybindingMatchesAction } from '../../../../shared/keybindings/matching'
import { isSyntheticCommandKeyEvent } from '@/lib/keyboard/synthetic-command-key-event'
import CommandPalette from './CommandPalette'
import { useCommandPaletteShortcut } from './use-command-palette-shortcut'

const initialAppState = useAppStore.getInitialState()
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
const cleanups: (() => void)[] = []
let openCommandPaletteListener: ((source: { browserPageId?: string }) => void) | null = null
let runWindowShortcutAction: ReturnType<typeof vi.fn>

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

function appendInput(value: string, className?: string): HTMLInputElement | HTMLTextAreaElement {
  const input = className ? document.createElement('textarea') : document.createElement('input')
  if (className) {
    input.className = className
  }
  input.value = value
  document.body.appendChild(input)
  input.focus()
  return input
}

async function openPaletteFrom(origin: Element): Promise<void> {
  act(() => {
    origin.dispatchEvent(paletteKeyEvent())
  })
  expect(useAppStore.getState().activeModal).toBe('command-palette')
  await screen.findByPlaceholderText('Type the name of a command to run.')
}

function createFakeEditor(container: HTMLElement, fileId: string, run: () => void) {
  let focused = true
  const editor: ActiveTextEditor['editor'] = Object.assign(Object.create(null), {
    getContainerDomNode: () => container,
    hasTextFocus: () => focused,
    onDidFocusEditorText: () => ({ dispose: () => {} }),
    getAction: (id: string) => (id === 'actions.find' ? { run, isSupported: () => true } : null),
    focus: () => {}
  })
  return {
    entry: {
      editor,
      fileId,
      readOnly: false,
      floating: false,
      listLanguages: () => []
    },
    focus: () => {
      focused = true
    }
  }
}

beforeEach(() => {
  useAppStore.setState(initialAppState, true)
  openCommandPaletteListener = null
  runWindowShortcutAction = vi.fn()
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
        },
        runWindowShortcutAction
      }
    }
  })
})

afterEach(() => {
  cleanup()
  for (const cleanupExtra of cleanups.splice(0)) {
    cleanupExtra()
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

describe('CommandPalette direct commands', () => {
  it('runs a window command directly and leaves the original input unchanged', async () => {
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      activeTabType: 'terminal',
      keybindings: {}
    })
    render(<Host />)
    const input = appendInput('keep window input')
    expect(input.value).toBe('keep window input')
    await openPaletteFrom(input)

    act(() => {
      screen.getByText('Open settings').click()
    })
    await vi.waitFor(() => {
      expect(runWindowShortcutAction).toHaveBeenCalledWith('app.settings')
    })
    expect(input.value).toBe('keep window input')
    expect(useAppStore.getState().activeModal).toBe('none')
  })

  it('runs an editor command directly and leaves the original editor input unchanged', async () => {
    const container = document.createElement('div')
    container.className = 'monaco-editor'
    const textarea = document.createElement('textarea')
    textarea.value = 'keep editor input'
    container.appendChild(textarea)
    document.body.appendChild(container)
    const findRun = vi.fn()
    const fake = createFakeEditor(container, 'file-1', findRun)
    cleanups.push(registerActiveTextEditor(fake.entry))
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      activeTabType: 'editor',
      activeFileId: 'file-1',
      keybindings: {}
    })
    render(<Host />)
    textarea.focus()
    await openPaletteFrom(textarea)

    act(() => {
      screen.getByText('Find in editor').click()
    })
    await vi.waitFor(() => {
      expect(findRun).toHaveBeenCalledTimes(1)
    })
    expect(textarea.value).toBe('keep editor input')
    expect(useAppStore.getState().activeModal).toBe('none')
  })

  it('runs a terminal command directly and leaves the original terminal input unchanged', async () => {
    const scope = document.createElement('div')
    const textarea = document.createElement('textarea')
    textarea.className = 'xterm-helper-textarea'
    textarea.value = 'keep terminal input'
    scope.appendChild(textarea)
    document.body.appendChild(scope)
    const terminalRun = vi.fn(() => true)
    cleanups.push(
      registerTerminalCommandTarget({
        tabId: 'term-1',
        getScope: () => scope,
        run: terminalRun
      })
    )
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      activeTabType: 'terminal',
      activeTabId: 'term-1',
      activeTabIdByWorktree: { 'wt-1': 'term-1' },
      terminalLayoutsByTabId: {},
      keybindings: {}
    })
    render(<Host />)
    textarea.focus()
    await openPaletteFrom(textarea)

    act(() => {
      screen.getByText('Search active pane').click()
    })
    await vi.waitFor(() => {
      expect(terminalRun).toHaveBeenCalledWith({ type: 'toggleSearch' }, textarea)
    })
    expect(textarea.value).toBe('keep terminal input')
    expect(useAppStore.getState().activeModal).toBe('none')
  })

  it('presses a synthetic chord on the real non-input ancestor and leaves the original input unchanged', async () => {
    const owner = document.createElement('div')
    const input = document.createElement('input')
    input.value = 'keep synthetic input'
    owner.appendChild(input)
    document.body.appendChild(owner)
    const ownerEvents: KeyboardEvent[] = []
    let actionRan = false
    const onOwnerKeyDown = (event: Event): void => {
      if (!(event instanceof KeyboardEvent)) {
        return
      }
      if (!keybindingMatchesAction('tab.newTerminal', event, shortcutPlatform)) {
        return
      }
      ownerEvents.push(event)
      actionRan = true
      event.preventDefault()
    }
    owner.addEventListener('keydown', onOwnerKeyDown)
    cleanups.push(() => owner.removeEventListener('keydown', onOwnerKeyDown))
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      activeTabType: 'terminal',
      keybindings: {}
    })
    render(<Host />)
    input.focus()
    await openPaletteFrom(input)

    const inputKeyDowns: KeyboardEvent[] = []
    const onInputKeyDown = (event: Event): void => {
      if (event instanceof KeyboardEvent) {
        inputKeyDowns.push(event)
      }
    }
    input.addEventListener('keydown', onInputKeyDown)
    cleanups.push(() => input.removeEventListener('keydown', onInputKeyDown))

    act(() => {
      screen.getByText('New terminal tab').click()
    })
    await vi.waitFor(() => {
      expect(ownerEvents).toHaveLength(1)
    })
    expect(actionRan).toBe(true)
    expect(ownerEvents[0].target).toBe(owner)
    expect(isSyntheticCommandKeyEvent(ownerEvents[0])).toBe(true)
    expect(inputKeyDowns).toEqual([])
    expect(input.value).toBe('keep synthetic input')
    expect(useAppStore.getState().activeModal).toBe('none')
  })
})
