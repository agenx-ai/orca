// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import {
  consumeBrowserFocusRequest,
  ORCA_BROWSER_FOCUS_REQUEST_EVENT
} from '@/components/browser-pane/host-guest/input/browser-focus'
import {
  useActiveTextEditor,
  registerActiveTextEditor,
  type ActiveTextEditor
} from '@/components/editor/monaco/active-text-editor-registry'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const initialMainState = useAppStore.getInitialState()

type FakeEditorHandle = {
  entry: ActiveTextEditor
  focus: () => void
}

function createFakeEditor(container: HTMLElement, fileId: string): FakeEditorHandle {
  let focused = true
  const focusListeners = new Set<() => void>()
  const editor: ActiveTextEditor['editor'] = Object.assign(Object.create(null), {
    getContainerDomNode: () => container,
    hasTextFocus: () => focused,
    onDidFocusEditorText: (listener: () => void) => {
      focusListeners.add(listener)
      return {
        dispose: () => {
          focusListeners.delete(listener)
        }
      }
    }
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
      for (const listener of focusListeners) {
        listener()
      }
    }
  }
}

function createEditorOrigin(fileId: string): {
  container: HTMLElement
  textarea: HTMLTextAreaElement
} {
  const container = document.createElement('div')
  container.className = 'monaco-editor'
  container.dataset.fileId = fileId
  const textarea = document.createElement('textarea')
  container.appendChild(textarea)
  document.body.appendChild(container)
  return { container, textarea }
}

function MainWindowProbe(): React.JSX.Element {
  const activeModal = useAppStore((state) => state.activeModal)
  const activeTabType = useAppStore((state) => state.activeTabType)
  const activeFileId = useAppStore((state) => state.activeFileId)
  const activeBrowserTabId = useAppStore((state) => state.activeBrowserTabId)
  const activeEditor = useActiveTextEditor()
  return (
    <output data-testid="main-window-probe">
      {`${activeModal}|${activeTabType}|${activeFileId}|${activeEditor?.fileId ?? 'none'}|${activeBrowserTabId ?? ''}`}
    </output>
  )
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

async function loadChildGraph() {
  vi.resetModules()
  const childReact = await import('react')
  const childReactDom = await import('react-dom/client')
  const childStoreModule = await import('@/store/index')
  const childRegistryModule = await import('@/components/editor/monaco/active-text-editor-registry')
  const childPaletteModule = await import('./CommandPalette')
  const childShortcutModule = await import('./use-command-palette-shortcut')
  const childBrowserFocusModule =
    await import('@/components/browser-pane/host-guest/input/browser-focus')
  return {
    React: childReact,
    createRoot: childReactDom.createRoot,
    store: childStoreModule.useAppStore,
    registry: childRegistryModule,
    CommandPalette: childPaletteModule.default,
    useCommandPaletteShortcut: childShortcutModule.useCommandPaletteShortcut,
    browserFocus: childBrowserFocusModule
  }
}

const cleanups: (() => void)[] = []
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')

beforeEach(() => {
  useAppStore.setState(initialMainState, true)
})

afterEach(() => {
  cleanup()
  for (const dispose of cleanups.splice(0)) {
    dispose()
  }
  useAppStore.setState(initialMainState, true)
  document.body.replaceChildren()
  if (originalApiDescriptor) {
    Object.defineProperty(window, 'api', originalApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
  vi.restoreAllMocks()
})

describe('command palette acts only within its own window', () => {
  it('runs a child palette command on the child editor and returns child focus without touching main', async () => {
    const mainOrigin = createEditorOrigin('main-file')
    const mainEditor = createFakeEditor(mainOrigin.container, 'main-file')
    const unregisterMain = registerActiveTextEditor(mainEditor.entry)
    cleanups.push(unregisterMain)
    const mainSettings = createGlobalSettingsFixture({ editorWordWrap: true })
    const mainUpdateSettings = vi.fn(async (updates: Partial<GlobalSettings>) => {
      useAppStore.setState((state) => ({
        settings: state.settings ? { ...state.settings, ...updates } : state.settings
      }))
    })
    useAppStore.setState({
      activeWorktreeId: 'wt-main',
      activeTabType: 'editor',
      activeFileId: 'main-file',
      activeModal: 'none',
      modalData: {},
      settings: mainSettings,
      updateSettings: mainUpdateSettings
    })
    const mainBefore = {
      activeModal: useAppStore.getState().activeModal,
      modalData: useAppStore.getState().modalData,
      activeTabType: useAppStore.getState().activeTabType,
      activeFileId: useAppStore.getState().activeFileId,
      settings: useAppStore.getState().settings
    }
    render(<MainWindowProbe />)
    expect(screen.getByTestId('main-window-probe').textContent).toBe(
      'none|editor|main-file|main-file|'
    )

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        ui: {
          onOpenCommandPalette: () => () => {},
          runWindowShortcutAction: vi.fn()
        }
      }
    })

    const child = await loadChildGraph()
    const childOrigin = createEditorOrigin('child-file')
    const childEditor = createFakeEditor(childOrigin.container, 'child-file')
    const childSettings = createGlobalSettingsFixture({ editorWordWrap: true })
    const childUpdateSettings = vi.fn(async (updates: Partial<GlobalSettings>) => {
      child.store.setState((state) => ({
        settings: state.settings ? { ...state.settings, ...updates } : state.settings
      }))
    })
    child.store.setState({
      activeWorktreeId: 'wt-child',
      activeTabType: 'editor',
      activeFileId: 'child-file',
      activeModal: 'none',
      modalData: {},
      settings: childSettings,
      updateSettings: childUpdateSettings
    })
    const unregisterChild = child.registry.registerActiveTextEditor(childEditor.entry)
    cleanups.push(unregisterChild)

    function ChildHost(): null {
      child.useCommandPaletteShortcut()
      return null
    }

    const childContainer = document.createElement('div')
    document.body.appendChild(childContainer)
    const root: Root = child.createRoot(childContainer)
    cleanups.push(() => {
      root.unmount()
      childContainer.remove()
    })
    await child.React.act(async () => {
      root.render(
        child.React.createElement(
          child.React.Fragment,
          null,
          child.React.createElement(ChildHost),
          child.React.createElement(child.CommandPalette)
        )
      )
    })

    childOrigin.textarea.focus()
    expect(document.activeElement).toBe(childOrigin.textarea)
    const openEvent = paletteKeyEvent()
    await child.React.act(async () => {
      childOrigin.textarea.dispatchEvent(openEvent)
    })
    expect(openEvent.defaultPrevented).toBe(true)
    expect(child.store.getState().activeModal).toBe('command-palette')

    let paletteInput: HTMLInputElement | null = null
    await vi.waitFor(() => {
      const input = document.querySelector('input')
      expect(input).not.toBeNull()
      paletteInput = input instanceof HTMLInputElement ? input : null
      expect(paletteInput).not.toBeNull()
    })
    if (!paletteInput) {
      throw new Error('child command palette input did not mount')
    }
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(paletteInput)
    })
    await child.React.act(async () => {})
    expect(child.registry.getActiveTextEditor()).toBe(childEditor.entry)

    const wordWrapRow = await screen.findByText('Toggle word wrap')
    await child.React.act(async () => {
      wordWrapRow.click()
    })
    await vi.waitFor(() => {
      expect(childUpdateSettings).toHaveBeenCalledWith({ editorWordWrap: false })
    })
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(childOrigin.textarea)
    })

    expect(childUpdateSettings).toHaveBeenCalledTimes(1)
    expect(child.store.getState().settings?.editorWordWrap).toBe(false)
    expect(child.store.getState().activeModal).toBe('none')
    expect(child.store.getState().activeFileId).toBe('child-file')
    expect(child.registry.getActiveTextEditor()).toBe(childEditor.entry)

    expect(mainUpdateSettings).not.toHaveBeenCalled()
    expect(useAppStore.getState().activeModal).toBe(mainBefore.activeModal)
    expect(useAppStore.getState().modalData).toEqual(mainBefore.modalData)
    expect(useAppStore.getState().activeTabType).toBe(mainBefore.activeTabType)
    expect(useAppStore.getState().activeFileId).toBe(mainBefore.activeFileId)
    expect(useAppStore.getState().settings).toBe(mainBefore.settings)
    expect(useAppStore.getState().settings?.editorWordWrap).toBe(true)
    expect(screen.getByTestId('main-window-probe').textContent).toBe(
      'none|editor|main-file|main-file|'
    )
  })

  it('returns browser focus only to the child page and leaves the main browser page untouched', async () => {
    const mainOrigin = createEditorOrigin('main-file')
    const mainEditor = createFakeEditor(mainOrigin.container, 'main-file')
    const unregisterMain = registerActiveTextEditor(mainEditor.entry)
    cleanups.push(unregisterMain)
    useAppStore.setState({
      activeWorktreeId: 'wt-main',
      activeTabType: 'browser',
      activeFileId: 'main-file',
      activeBrowserTabId: 'main-browser-tab',
      activeModal: 'none',
      modalData: {}
    })
    render(<MainWindowProbe />)
    const mainProbeBefore = screen.getByTestId('main-window-probe').textContent
    expect(mainProbeBefore).toBe('none|browser|main-file|none|main-browser-tab')

    const mainPage = document.createElement('webview')
    mainPage.dataset.pageId = 'main-page'
    mainPage.tabIndex = -1
    document.body.appendChild(mainPage)
    const childPage = document.createElement('webview')
    childPage.dataset.pageId = 'child-page'
    childPage.tabIndex = -1
    document.body.appendChild(childPage)

    const registeredListeners: ((source: { browserPageId?: string }) => void)[] = []
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        ui: {
          onOpenCommandPalette: (callback: (source: { browserPageId?: string }) => void) => {
            registeredListeners.push(callback)
            return () => {
              const index = registeredListeners.indexOf(callback)
              if (index !== -1) {
                registeredListeners.splice(index, 1)
              }
            }
          },
          runWindowShortcutAction: vi.fn()
        }
      }
    })

    const child = await loadChildGraph()
    child.store.setState({
      activeWorktreeId: 'wt-child',
      activeTabType: 'browser',
      activeFileId: 'child-file',
      activeBrowserTabId: 'child-browser-tab',
      activeModal: 'none',
      modalData: {}
    })
    function ChildHost(): null {
      child.useCommandPaletteShortcut()
      return null
    }
    const childContainer = document.createElement('div')
    document.body.appendChild(childContainer)
    const root: Root = child.createRoot(childContainer)
    cleanups.push(() => {
      root.unmount()
      childContainer.remove()
    })
    await child.React.act(async () => {
      root.render(
        child.React.createElement(
          child.React.Fragment,
          null,
          child.React.createElement(ChildHost),
          child.React.createElement(child.CommandPalette)
        )
      )
    })
    expect(registeredListeners).toHaveLength(1)

    childPage.focus()
    expect(document.activeElement).toBe(childPage)
    const focusEvents: unknown[] = []
    const onBrowserFocus = (event: Event): void => {
      if (event instanceof CustomEvent) {
        focusEvents.push(event.detail)
      }
    }
    window.addEventListener(ORCA_BROWSER_FOCUS_REQUEST_EVENT, onBrowserFocus)
    cleanups.push(() => {
      window.removeEventListener(ORCA_BROWSER_FOCUS_REQUEST_EVENT, onBrowserFocus)
      child.browserFocus.consumeBrowserFocusRequest('child-page')
      consumeBrowserFocusRequest('child-page')
    })

    const deliverOpen = registeredListeners[0]
    if (!deliverOpen) {
      throw new Error('child hook did not subscribe to ui:openCommandPalette')
    }
    await child.React.act(async () => {
      deliverOpen({ browserPageId: 'child-page' })
    })
    expect(child.store.getState().activeModal).toBe('command-palette')
    expect(child.store.getState().modalData).toEqual({ browserPageId: 'child-page' })
    expect(useAppStore.getState().activeModal).toBe('none')
    expect(useAppStore.getState().modalData).toEqual({})

    await child.React.act(async () => {
      child.store.getState().closeModal()
    })
    await vi.waitFor(() => {
      expect(focusEvents).toEqual([{ pageId: 'child-page', target: 'webview' }])
    })
    expect(child.store.getState().activeModal).toBe('none')
    expect(child.browserFocus.consumeBrowserFocusRequest('child-page')).toBe('webview')
    expect(child.browserFocus.consumeBrowserFocusRequest('main-page')).toBeNull()
    expect(consumeBrowserFocusRequest('child-page')).toBeNull()
    expect(consumeBrowserFocusRequest('main-page')).toBeNull()

    expect(useAppStore.getState().activeModal).toBe('none')
    expect(useAppStore.getState().modalData).toEqual({})
    expect(useAppStore.getState().activeBrowserTabId).toBe('main-browser-tab')
    expect(useAppStore.getState().activeFileId).toBe('main-file')
    expect(screen.getByTestId('main-window-probe').textContent).toBe(mainProbeBefore)
    expect(editorProbeUnchanged()).toBe(true)
  })
})

function editorProbeUnchanged(): boolean {
  const origin = document.querySelector('.monaco-editor[data-file-id="main-file"]')
  return origin instanceof HTMLElement && origin.querySelector('textarea') !== null
}
