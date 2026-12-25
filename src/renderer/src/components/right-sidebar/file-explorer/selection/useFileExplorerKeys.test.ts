// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { createFileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import { registerFileExplorerStickyRename } from './file-explorer-key-commands'
import type { TreeNode } from '../tree/file-explorer-types'
import { useFileExplorerKeys } from './useFileExplorerKeys'

const initialStoreState = useAppStore.getState()
const originalUserAgent = navigator.userAgent

function setUserAgent(value: string): void {
  Object.defineProperty(navigator, 'userAgent', {
    value,
    configurable: true
  })
}

function buildWorkspaceDom(): {
  shell: HTMLDivElement
  viewport: HTMLDivElement
  rowButton: HTMLButtonElement
  filterInput: HTMLInputElement
  chatPrompt: HTMLDivElement
  terminalTextarea: HTMLTextAreaElement
  editorTextarea: HTMLTextAreaElement
} {
  const shell = document.createElement('div')
  shell.setAttribute('data-orca-explorer-shell', '')
  const filterWrap = document.createElement('div')
  filterWrap.setAttribute('data-ignore-file-explorer-keys', 'true')
  const filterInput = document.createElement('input')
  filterWrap.appendChild(filterInput)
  const viewport = document.createElement('div')
  viewport.tabIndex = -1
  const rowButton = document.createElement('button')
  viewport.appendChild(rowButton)
  shell.append(filterWrap, viewport)

  const chatRoot = document.createElement('div')
  chatRoot.setAttribute('data-native-chat-root', '')
  const chatPrompt = document.createElement('div')
  chatPrompt.setAttribute('data-native-chat-prompt-editor', '')
  chatPrompt.contentEditable = 'true'
  chatRoot.appendChild(chatPrompt)

  const terminalTextarea = document.createElement('textarea')
  terminalTextarea.className = 'xterm-helper-textarea'

  const editorTextarea = document.createElement('textarea')
  editorTextarea.className = 'inputarea'

  document.body.append(shell, chatRoot, terminalTextarea, editorTextarea)
  return {
    shell,
    viewport,
    rowButton,
    filterInput,
    chatPrompt,
    terminalTextarea,
    editorTextarea
  }
}

function renderExplorerKeys(
  container: HTMLDivElement,
  overrides: Partial<Parameters<typeof useFileExplorerKeys>[0]> = {}
) {
  return renderHook(
    (props: Partial<Parameters<typeof useFileExplorerKeys>[0]>) =>
      useFileExplorerKeys({
        containerRef: { current: container },
        treeRef: { current: null },
        rowProjection: createFileExplorerRowProjection([]),
        expandedPaths: new Set(),
        canToggleDirectories: true,
        inlineInput: null,
        selectedPaths: new Set(),
        selectedNode: null,
        activateNode: () => {},
        moveSelection: () => {},
        toggleDir: () => {},
        startRename: () => {},
        requestDelete: () => {},
        requestDeleteAll: () => {},
        scrollToIndex: () => {},
        activeWorktreeId: 'wt-1',
        pathOwner: 'unresolved',
        ...props
      }),
    { initialProps: overrides }
  )
}

function dispatchKey(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init
  })
  target.dispatchEvent(event)
  return event
}

describe('useFileExplorerKeys', () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({
      settings: {
        ...(initialStoreState.settings ?? getDefaultSettings('/fixture-home')),
        terminalShortcutPolicy: 'orca-first'
      },
      rightSidebarOpen: true,
      rightSidebarTab: 'explorer',
      rightSidebarExplorerView: 'files',
      activeWorktreeId: 'wt-1',
      showDotfilesByWorktree: {},
      keybindings: {}
    })
    setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
  })

  afterEach(() => {
    cleanup()
    document.body.innerHTML = ''
    setUserAgent(originalUserAgent)
    vi.restoreAllMocks()
  })

  it('toggles per-worktree dotfiles only when the explorer is focused and swallows repeats', () => {
    const { shell, viewport, rowButton, chatPrompt, terminalTextarea, editorTextarea } =
      buildWorkspaceDom()
    const { unmount } = renderExplorerKeys(shell)

    // Ignores chatbox, terminal, and editor focus outside the explorer.
    for (const outsideTarget of [chatPrompt, terminalTextarea, editorTextarea]) {
      outsideTarget.focus()
      const outsideEvent = dispatchKey(outsideTarget, {
        key: '.',
        code: 'Period',
        metaKey: true,
        shiftKey: true
      })
      expect(outsideEvent.defaultPrevented).toBe(false)
      expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBeUndefined()
    }

    // Works when a row inside the explorer is focused.
    rowButton.focus()
    const fromRow = dispatchKey(rowButton, {
      key: '.',
      code: 'Period',
      metaKey: true,
      shiftKey: true
    })
    expect(fromRow.defaultPrevented).toBe(true)
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBe(false)

    // Swallows held repeats without toggling again.
    const repeated = dispatchKey(rowButton, {
      key: '.',
      code: 'Period',
      metaKey: true,
      shiftKey: true,
      repeat: true
    })
    expect(repeated.defaultPrevented).toBe(true)
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBe(false)

    // Works when the explorer viewport background itself is focused.
    viewport.focus()
    const fromViewport = dispatchKey(viewport, {
      key: '>',
      code: 'Period',
      metaKey: true,
      shiftKey: true
    })
    expect(fromViewport.defaultPrevented).toBe(true)
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBeUndefined()
    unmount()
  })

  it('uses Ctrl+Shift+. on Linux/Windows and respects custom rebindings when explorer is focused', () => {
    setUserAgent('Mozilla/5.0 (X11; Linux x86_64)')
    const { shell, rowButton } = buildWorkspaceDom()
    const { unmount } = renderExplorerKeys(shell)
    rowButton.focus()

    dispatchKey(rowButton, { key: '>', code: 'Period', ctrlKey: true, shiftKey: true })
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBe(false)

    act(() => {
      useAppStore.setState({ keybindings: { 'fileExplorer.toggleDotfiles': ['Mod+H'] } })
    })
    dispatchKey(rowButton, { key: '>', code: 'Period', ctrlKey: true, shiftKey: true })
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBe(false)

    dispatchKey(rowButton, { key: 'h', code: 'KeyH', ctrlKey: true })
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBeUndefined()
    unmount()
  })

  it('ignores filter input, inline input, and hidden explorer states', () => {
    const { shell, rowButton, filterInput } = buildWorkspaceDom()
    const { rerender, unmount } = renderExplorerKeys(shell)

    filterInput.focus()
    const inputEvent = dispatchKey(filterInput, {
      key: '.',
      code: 'Period',
      metaKey: true,
      shiftKey: true
    })
    expect(inputEvent.defaultPrevented).toBe(false)
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBeUndefined()

    rowButton.focus()
    rerender({
      inlineInput: { type: 'file', parentPath: '/repo', depth: 0 }
    })
    const inlineEvent = dispatchKey(rowButton, {
      key: '.',
      code: 'Period',
      metaKey: true,
      shiftKey: true
    })
    expect(inlineEvent.defaultPrevented).toBe(false)
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBeUndefined()

    rerender({ inlineInput: null })
    rowButton.focus()
    act(() => {
      useAppStore.setState({ rightSidebarExplorerView: 'search' })
    })
    const searchViewEvent = dispatchKey(rowButton, {
      key: '.',
      code: 'Period',
      metaKey: true,
      shiftKey: true
    })
    expect(searchViewEvent.defaultPrevented).toBe(false)
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBeUndefined()

    act(() => {
      useAppStore.setState({ rightSidebarExplorerView: 'files', rightSidebarOpen: false })
    })
    const closedSidebarEvent = dispatchKey(rowButton, {
      key: '.',
      code: 'Period',
      metaKey: true,
      shiftKey: true
    })
    expect(closedSidebarEvent.defaultPrevented).toBe(false)
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBeUndefined()
    unmount()
  })

  it('leaves native Enter on tree controls and gives a bound delete priority over Windows activation', () => {
    setUserAgent('Windows')
    const { shell, viewport, rowButton } = buildWorkspaceDom()
    const node = { name: 'a', path: '/repo/a', relativePath: 'a', isDirectory: false, depth: 0 }
    const row = document.createElement('div')
    row.dataset.index = '0'
    rowButton.setAttribute('data-file-explorer-row', '')
    viewport.append(row)
    row.append(rowButton)
    const retry = viewport.appendChild(document.createElement('button'))
    const activateNode = vi.fn()
    const startRename = vi.fn()
    const requestDeleteAll = vi.fn()
    useAppStore.setState({ keybindings: { 'fileExplorer.delete': ['Enter'] } })
    renderExplorerKeys(shell, {
      treeRef: { current: viewport },
      rowProjection: createFileExplorerRowProjection([node]),
      selectedNode: node,
      activateNode,
      startRename,
      requestDeleteAll
    })
    retry.focus()
    expect(dispatchKey(retry, { key: 'Enter' }).defaultPrevented).toBe(false)
    expect(dispatchKey(retry, { key: 'F2' }).defaultPrevented).toBe(false)
    expect(requestDeleteAll).not.toHaveBeenCalled()

    const sticky = viewport.appendChild(document.createElement('button'))
    const renameSticky = vi.fn()
    const unregister = registerFileExplorerStickyRename(sticky, renameSticky)
    try {
      sticky.focus()
      expect(dispatchKey(sticky, { key: 'Enter' }).defaultPrevented).toBe(false)
      expect(dispatchKey(sticky, { key: 'F2' }).defaultPrevented).toBe(true)
      expect(renameSticky).toHaveBeenCalledTimes(1)
      expect(startRename).not.toHaveBeenCalled()

      act(() =>
        useAppStore.setState({
          keybindings: {
            'fileExplorer.rename': ['DoubleTap+Ctrl'],
            'fileExplorer.delete': ['Enter']
          }
        })
      )
      const control = { key: 'Control', code: 'ControlLeft', ctrlKey: true }
      expect(dispatchKey(sticky, control).defaultPrevented).toBe(false)
      sticky.dispatchEvent(
        new KeyboardEvent('keyup', { ...control, bubbles: true, ctrlKey: false })
      )
      expect(dispatchKey(sticky, control).defaultPrevented).toBe(true)
      expect(renameSticky).toHaveBeenCalledTimes(2)
    } finally {
      unregister()
    }

    rowButton.focus()
    dispatchKey(rowButton, { key: 'Enter' })
    expect(requestDeleteAll).toHaveBeenCalledExactlyOnceWith([node])
    expect(activateNode).not.toHaveBeenCalled()

    act(() => useAppStore.setState({ keybindings: {} }))
    dispatchKey(rowButton, { key: 'Enter' })
    expect(activateNode).toHaveBeenCalledExactlyOnceWith(node)
  })

  it('renames with Enter on Linux and macOS while Windows uses F2 and activates with Enter', () => {
    const fileNode = {
      name: 'a.ts',
      path: '/repo/a.ts',
      relativePath: 'a.ts',
      isDirectory: false,
      depth: 0
    }
    const dirNode = {
      name: 'src',
      path: '/repo/src',
      relativePath: 'src',
      isDirectory: true,
      depth: 0
    }

    for (const agent of [
      'Mozilla/5.0 (X11; Linux x86_64)',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
    ]) {
      setUserAgent(agent)
      const { shell, viewport, rowButton } = buildWorkspaceDom()
      const row = document.createElement('div')
      row.dataset.index = '0'
      rowButton.setAttribute('data-file-explorer-row', '')
      viewport.append(row)
      row.append(rowButton)
      const startRename = vi.fn()
      const activateNode = vi.fn()
      const toggleDir = vi.fn()
      const { unmount } = renderExplorerKeys(shell, {
        treeRef: { current: viewport },
        rowProjection: createFileExplorerRowProjection([fileNode]),
        selectedNode: fileNode,
        startRename,
        activateNode,
        toggleDir
      })
      rowButton.focus()
      const enter = dispatchKey(rowButton, { key: 'Enter' })
      expect(enter.defaultPrevented).toBe(true)
      expect(startRename).toHaveBeenCalledExactlyOnceWith(fileNode)
      expect(activateNode).not.toHaveBeenCalled()
      expect(toggleDir).not.toHaveBeenCalled()
      unmount()
      document.body.innerHTML = ''
    }

    setUserAgent('Windows')
    const { shell, viewport } = buildWorkspaceDom()
    const buttons = [fileNode, dirNode].map((_node, index) => {
      const row = document.createElement('div')
      row.dataset.index = String(index)
      const button = document.createElement('button')
      button.setAttribute('data-file-explorer-row', '')
      row.appendChild(button)
      viewport.appendChild(row)
      return button
    })
    const startRename = vi.fn()
    const activateNode = vi.fn()
    renderExplorerKeys(shell, {
      treeRef: { current: viewport },
      rowProjection: createFileExplorerRowProjection([fileNode, dirNode]),
      selectedNode: fileNode,
      startRename,
      activateNode
    })
    buttons[0].focus()
    expect(dispatchKey(buttons[0], { key: 'F2' }).defaultPrevented).toBe(true)
    expect(startRename).toHaveBeenCalledExactlyOnceWith(fileNode)
    const fileEnter = dispatchKey(buttons[0], { key: 'Enter' })
    expect(fileEnter.defaultPrevented).toBe(true)
    expect(activateNode).toHaveBeenCalledExactlyOnceWith(fileNode)
    expect(startRename).toHaveBeenCalledTimes(1)

    buttons[1].focus()
    expect(dispatchKey(buttons[1], { key: 'Enter' }).defaultPrevented).toBe(true)
    expect(activateNode).toHaveBeenCalledTimes(2)
    expect(activateNode).toHaveBeenLastCalledWith(dirNode)
    expect(startRename).toHaveBeenCalledTimes(1)
  })

  it('moves focus to the explorer viewport if hiding dotfiles unmounts a focused explorer row', () => {
    const rafCallbacks: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })

    const { shell, viewport, rowButton } = buildWorkspaceDom()
    const { unmount } = renderExplorerKeys(shell)
    rowButton.focus()

    dispatchKey(rowButton, { key: '.', code: 'Period', metaKey: true, shiftKey: true })
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBe(false)

    rowButton.remove()
    document.body.focus()
    for (const cb of rafCallbacks) {
      cb(0)
    }

    expect(document.activeElement).toBe(viewport)
    dispatchKey(viewport, { key: '.', code: 'Period', metaKey: true, shiftKey: true })
    expect(useAppStore.getState().showDotfilesByWorktree['wt-1']).toBeUndefined()
    unmount()
  })

  it('routes rebound cut, copy, and paste shortcuts to the clipboard handlers instead of the defaults', () => {
    setUserAgent('Mozilla/5.0 (X11; Linux x86_64)')
    const { shell, viewport, rowButton } = buildWorkspaceDom()
    const node = {
      name: 'a.ts',
      path: '/repo/a.ts',
      relativePath: 'a.ts',
      isDirectory: false,
      depth: 0
    }
    const row = document.createElement('div')
    row.dataset.index = '0'
    rowButton.setAttribute('data-file-explorer-row', '')
    viewport.append(row)
    row.append(rowButton)
    const clipboard = { cut: vi.fn(), copy: vi.fn(), paste: vi.fn() }
    useAppStore.setState({
      keybindings: {
        'fileExplorer.cut': ['Mod+Alt+X'],
        'fileExplorer.copy': ['Mod+Alt+C'],
        'fileExplorer.paste': ['Mod+Alt+V']
      }
    })
    renderExplorerKeys(shell, {
      treeRef: { current: viewport },
      rowProjection: createFileExplorerRowProjection([node]),
      selectedNode: node,
      clipboard
    })
    rowButton.focus()

    for (const [key, code] of [
      ['x', 'KeyX'],
      ['c', 'KeyC'],
      ['v', 'KeyV']
    ]) {
      const event = dispatchKey(rowButton, { key, code, ctrlKey: true })
      expect(event.defaultPrevented).toBe(false)
    }
    expect(clipboard.cut).not.toHaveBeenCalled()
    expect(clipboard.copy).not.toHaveBeenCalled()
    expect(clipboard.paste).not.toHaveBeenCalled()

    expect(
      dispatchKey(rowButton, { key: 'x', code: 'KeyX', ctrlKey: true, altKey: true })
        .defaultPrevented
    ).toBe(true)
    expect(clipboard.cut).toHaveBeenCalledExactlyOnceWith(node)
    expect(
      dispatchKey(rowButton, { key: 'c', code: 'KeyC', ctrlKey: true, altKey: true })
        .defaultPrevented
    ).toBe(true)
    expect(clipboard.copy).toHaveBeenCalledExactlyOnceWith(node)
    expect(
      dispatchKey(rowButton, { key: 'v', code: 'KeyV', ctrlKey: true, altKey: true })
        .defaultPrevented
    ).toBe(true)
    expect(clipboard.paste).toHaveBeenCalledExactlyOnceWith(node, { allowOsPaste: true })
  })

  it('gates Windows OS paste on tree focus while keeping existing cut/copy and editable focus untouched', () => {
    setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    const { shell, viewport, rowButton, filterInput, terminalTextarea, editorTextarea } =
      buildWorkspaceDom()
    const toolbarButton = document.createElement('button')
    shell.prepend(toolbarButton)
    const node = {
      name: 'a.ts',
      path: '/repo/a.ts',
      relativePath: 'a.ts',
      isDirectory: false,
      depth: 0
    }
    const row = document.createElement('div')
    row.dataset.index = '0'
    rowButton.setAttribute('data-file-explorer-row', '')
    viewport.append(row)
    row.append(rowButton)

    const clipboard = { cut: vi.fn(), copy: vi.fn(), paste: vi.fn() }
    const { rerender, unmount } = renderExplorerKeys(shell, {
      treeRef: { current: viewport },
      rowProjection: createFileExplorerRowProjection([node]),
      selectedNode: node,
      clipboard
    })

    // Filter input, editor, and terminal must not trigger explorer paste.
    for (const outside of [filterInput, editorTextarea, terminalTextarea]) {
      outside.focus()
      const event = dispatchKey(outside, { key: 'v', code: 'KeyV', ctrlKey: true })
      expect(event.defaultPrevented).toBe(false)
    }
    expect(clipboard.paste).not.toHaveBeenCalled()

    // Toolbar focus keeps existing Cut/Copy shortcuts and disables OS paste on Ctrl+V.
    toolbarButton.focus()
    expect(
      dispatchKey(toolbarButton, { key: 'c', code: 'KeyC', ctrlKey: true }).defaultPrevented
    ).toBe(true)
    expect(clipboard.copy).toHaveBeenCalledExactlyOnceWith(node)
    expect(
      dispatchKey(toolbarButton, { key: 'x', code: 'KeyX', ctrlKey: true }).defaultPrevented
    ).toBe(true)
    expect(clipboard.cut).toHaveBeenCalledExactlyOnceWith(node)
    expect(
      dispatchKey(toolbarButton, { key: 'v', code: 'KeyV', ctrlKey: true }).defaultPrevented
    ).toBe(true)
    expect(clipboard.paste).toHaveBeenLastCalledWith(node, { allowOsPaste: false })

    // Inline input inside the tree must keep native paste untouched.
    clipboard.paste.mockClear()
    rowButton.focus()
    rerender({
      treeRef: { current: viewport },
      rowProjection: createFileExplorerRowProjection([node]),
      selectedNode: node,
      clipboard,
      inlineInput: { type: 'file', parentPath: '/repo', depth: 0 }
    })
    expect(dispatchKey(rowButton, { key: 'v', code: 'KeyV', ctrlKey: true }).defaultPrevented).toBe(
      false
    )
    expect(clipboard.paste).not.toHaveBeenCalled()

    // Focused tree row and tree viewport allow Windows OS paste; held repeat is swallowed.
    rerender({
      treeRef: { current: viewport },
      rowProjection: createFileExplorerRowProjection([node]),
      selectedNode: node,
      clipboard,
      inlineInput: null
    })
    rowButton.focus()
    expect(dispatchKey(rowButton, { key: 'v', code: 'KeyV', ctrlKey: true }).defaultPrevented).toBe(
      true
    )
    expect(
      dispatchKey(rowButton, { key: 'v', code: 'KeyV', ctrlKey: true, repeat: true })
        .defaultPrevented
    ).toBe(true)
    expect(clipboard.paste).toHaveBeenCalledTimes(1)
    expect(clipboard.paste).toHaveBeenLastCalledWith(node, { allowOsPaste: true })

    viewport.focus()
    expect(dispatchKey(viewport, { key: 'v', code: 'KeyV', ctrlKey: true }).defaultPrevented).toBe(
      true
    )
    expect(clipboard.paste).toHaveBeenCalledTimes(2)
    expect(clipboard.paste).toHaveBeenLastCalledWith(node, { allowOsPaste: true })
    unmount()
  })
})

describe('useFileExplorerKeys delete target', () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({
      rightSidebarOpen: true,
      rightSidebarTab: 'explorer',
      rightSidebarExplorerView: 'files',
      keybindings: {}
    })
    setUserAgent('Mozilla/5.0 (X11; Linux x86_64)')
  })

  afterEach(() => {
    cleanup()
    document.body.innerHTML = ''
    setUserAgent(originalUserAgent)
  })

  const row = (name: string): TreeNode => ({
    name,
    path: `/repo/${name}`,
    relativePath: name,
    isDirectory: false,
    depth: 0
  })

  function pressDelete(selected: string[], focused: string) {
    const rows: TreeNode[] = [row('a'), row('x'), { ...row('o'), outsideProject: true }]
    const shell = document.createElement('div')
    const buttons = new Map<string, HTMLButtonElement>()
    rows.forEach((node, index) => {
      const wrapper = document.createElement('div')
      wrapper.dataset.index = String(index)
      const button = document.createElement('button')
      wrapper.appendChild(button)
      shell.appendChild(wrapper)
      buttons.set(node.name, button)
    })
    document.body.appendChild(shell)
    const requestDeleteAll = vi.fn()
    renderExplorerKeys(shell, {
      rowProjection: createFileExplorerRowProjection(rows),
      selectedPaths: new Set(selected.map((name) => `/repo/${name}`)),
      requestDeleteAll
    })

    const target = buttons.get(focused)
    if (!target) {
      throw new Error(`missing row ${focused}`)
    }
    target.focus()
    dispatchKey(target, { key: 'Delete', code: 'Delete' })
    return requestDeleteAll
  }

  it.each([
    { name: 'selected row, focus on another row', selected: ['a'], focused: 'x', want: ['a'] },
    {
      name: 'selected row while an outside row is focused',
      selected: ['a'],
      focused: 'o',
      want: ['a']
    },
    { name: 'mixed selection skips outside rows', selected: ['a', 'o'], focused: 'o', want: ['a'] }
  ])('$name', ({ selected, focused, want }) => {
    const requestDeleteAll = pressDelete(selected, focused)
    expect(requestDeleteAll).toHaveBeenCalledTimes(1)
    expect(requestDeleteAll.mock.calls[0][0].map((node: TreeNode) => node.name)).toEqual(want)
  })

  it('does not fall back to the focused row when only outside rows are selected', () => {
    expect(pressDelete(['o'], 'x')).not.toHaveBeenCalled()
  })
})
