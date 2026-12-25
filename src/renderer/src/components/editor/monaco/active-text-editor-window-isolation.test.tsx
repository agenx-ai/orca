// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import {
  findTextEditorForFocus,
  getActiveTextEditor,
  registerActiveTextEditor,
  type ActiveTextEditor
} from './active-text-editor-registry'

const initialMainState = useAppStore.getInitialState()
const cleanups: (() => void)[] = []

beforeEach(() => {
  useAppStore.setState(initialMainState, true)
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup()
  }
  useAppStore.setState(initialMainState, true)
  document.body.replaceChildren()
})

function createFakeEditor(
  container: HTMLElement,
  initiallyFocused: boolean
): {
  entry: ActiveTextEditor
  focus: () => void
} {
  let focused = initiallyFocused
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
  const entry: ActiveTextEditor = {
    editor,
    fileId: container.dataset.fileId ?? '',
    readOnly: false,
    floating: false,
    listLanguages: () => []
  }
  return {
    entry,
    focus: () => {
      focused = true
      for (const listener of focusListeners) {
        listener()
      }
    }
  }
}

function createEditorElement(
  worktreeId: string,
  fileId: string
): {
  container: HTMLElement
  textarea: HTMLTextAreaElement
} {
  const container = document.createElement('div')
  container.className = 'monaco-editor'
  container.dataset.worktreeId = worktreeId
  container.dataset.fileId = fileId
  const textarea = document.createElement('textarea')
  container.appendChild(textarea)
  document.body.appendChild(container)
  return { container, textarea }
}

async function loadChildWindow() {
  vi.resetModules()
  const childStoreModule = await import('@/store/index')
  const childRegistryModule = await import('./active-text-editor-registry')
  return {
    store: childStoreModule.useAppStore,
    registry: childRegistryModule
  }
}

describe('active text editor registry stays per window', () => {
  it('keeps main and child active editors and focus lookups isolated', async () => {
    const mainEditorElement = createEditorElement('wt-main', 'main-file')
    const childEditorElement = createEditorElement('wt-child', 'child-file')

    useAppStore.setState({
      activeWorktreeId: 'wt-main',
      activeTabType: 'editor',
      activeFileId: 'main-file'
    })
    const mainEditor = createFakeEditor(mainEditorElement.container, true)
    const unregisterMain = registerActiveTextEditor(mainEditor.entry)
    cleanups.push(unregisterMain)

    const child = await loadChildWindow()
    child.store.setState({
      activeWorktreeId: 'wt-child',
      activeTabType: 'editor',
      activeFileId: 'child-file'
    })
    const childEditor = createFakeEditor(childEditorElement.container, true)
    const unregisterChild = child.registry.registerActiveTextEditor(childEditor.entry)
    cleanups.push(unregisterChild)

    expect(getActiveTextEditor()).toBe(mainEditor.entry)
    expect(child.registry.getActiveTextEditor()).toBe(childEditor.entry)
    expect(findTextEditorForFocus(mainEditorElement.textarea, false)).toBe(mainEditor.entry)
    expect(child.registry.findTextEditorForFocus(childEditorElement.textarea, false)).toBe(
      childEditor.entry
    )

    const childSecondElement = createEditorElement('wt-child', 'child-file-2')
    const childSecond = createFakeEditor(childSecondElement.container, false)
    const unregisterChildSecond = child.registry.registerActiveTextEditor(childSecond.entry)
    cleanups.push(unregisterChildSecond)
    expect(child.registry.getActiveTextEditor()).toBe(childEditor.entry)

    child.store.setState({ activeFileId: 'child-file-2' })
    expect(child.registry.getActiveTextEditor()).toBe(childSecond.entry)
    expect(child.registry.findTextEditorForFocus(null, false)).toBe(childSecond.entry)

    childSecond.focus()
    expect(child.registry.getActiveTextEditor()).toBe(childSecond.entry)
    expect(getActiveTextEditor()).toBe(mainEditor.entry)
    expect(findTextEditorForFocus(null, false)).toBe(mainEditor.entry)

    child.store.setState({ activeFileId: 'child-missing' })
    expect(child.registry.getActiveTextEditor()).toBeNull()
    expect(child.registry.findTextEditorForFocus(null, false)).toBeNull()

    expect(useAppStore.getState().activeFileId).toBe('main-file')
    expect(getActiveTextEditor()).toBe(mainEditor.entry)
    expect(findTextEditorForFocus(mainEditorElement.textarea, false)).toBe(mainEditor.entry)
  })
})
