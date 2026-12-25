// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { createFileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import { useFileExplorerKeys } from './useFileExplorerKeys'

const initialStoreState = useAppStore.getInitialState()

const nodes: TreeNode[] = [
  { name: 'src', path: '/repo/src', relativePath: 'src', isDirectory: true, depth: 0 },
  { name: 'Scripts', path: '/repo/Scripts', relativePath: 'Scripts', isDirectory: true, depth: 0 },
  { name: 'docs', path: '/repo/docs', relativePath: 'docs', isDirectory: true, depth: 0 },
  {
    name: 'package.json',
    path: '/repo/package.json',
    relativePath: 'package.json',
    isDirectory: false,
    depth: 0
  },
  {
    name: 'pnpm-lock.yaml',
    path: '/repo/pnpm-lock.yaml',
    relativePath: 'pnpm-lock.yaml',
    isDirectory: false,
    depth: 0
  },
  {
    name: 'README.md',
    path: '/repo/README.md',
    relativePath: 'README.md',
    isDirectory: false,
    depth: 0
  }
]

function buildTreeDom(): {
  shell: HTMLDivElement
  viewport: HTMLDivElement
  buttons: HTMLButtonElement[]
} {
  const shell = document.createElement('div')
  const viewport = document.createElement('div')
  viewport.tabIndex = -1
  const buttons = nodes.map((node, index) => {
    const wrapper = document.createElement('div')
    wrapper.dataset.index = String(index)
    const button = document.createElement('button')
    button.setAttribute('data-file-explorer-row', '')
    button.textContent = node.name
    wrapper.appendChild(button)
    viewport.appendChild(wrapper)
    return button
  })
  shell.appendChild(viewport)
  document.body.appendChild(shell)
  return { shell, viewport, buttons }
}

function dispatchKey(target: EventTarget, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    code: `Key${key.toUpperCase()}`,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(event)
  return event
}

function renderKeys(
  shell: HTMLDivElement,
  viewport: HTMLDivElement,
  overrides: Partial<Parameters<typeof useFileExplorerKeys>[0]> = {}
) {
  return renderHook(
    (props: Partial<Parameters<typeof useFileExplorerKeys>[0]>) =>
      useFileExplorerKeys({
        containerRef: { current: shell },
        treeRef: { current: viewport },
        rowProjection: createFileExplorerRowProjection(nodes),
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

describe('useFileExplorerKeys type navigation', () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({
      rightSidebarOpen: true,
      rightSidebarTab: 'explorer',
      rightSidebarExplorerView: 'files',
      activeWorktreeId: 'wt-1',
      keybindings: {}
    })
  })

  afterEach(() => {
    cleanup()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('scrolls to and focuses the typed row when the tree has focus', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0)
      return 1
    })
    const { shell, viewport, buttons } = buildTreeDom()
    const moveSelection = vi.fn()
    const scrollToIndex = vi.fn()
    const { unmount } = renderKeys(shell, viewport, { moveSelection, scrollToIndex })

    buttons[0].focus()
    const first = dispatchKey(buttons[0], 'p')
    expect(first.defaultPrevented).toBe(true)
    expect(moveSelection).toHaveBeenLastCalledWith('/repo/package.json', 'replace')
    expect(scrollToIndex).toHaveBeenLastCalledWith(3)
    expect(document.activeElement).toBe(buttons[3])

    // A second quick press cycles to the next row starting with the same letter.
    const second = dispatchKey(buttons[3], 'p')
    expect(second.defaultPrevented).toBe(true)
    expect(moveSelection).toHaveBeenLastCalledWith('/repo/pnpm-lock.yaml', 'replace')
    expect(scrollToIndex).toHaveBeenLastCalledWith(4)
    expect(document.activeElement).toBe(buttons[4])
    unmount()
  })

  it('does not intercept typing inside editable inputs or while inline editing', () => {
    const { shell, viewport, buttons } = buildTreeDom()
    const input = document.createElement('input')
    viewport.appendChild(input)
    const moveSelection = vi.fn()
    const scrollToIndex = vi.fn()
    const { rerender, unmount } = renderKeys(shell, viewport, { moveSelection, scrollToIndex })

    input.focus()
    const inputEvent = dispatchKey(input, 'p')
    expect(inputEvent.defaultPrevented).toBe(false)
    expect(moveSelection).not.toHaveBeenCalled()
    expect(scrollToIndex).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(input)

    buttons[0].focus()
    rerender({
      inlineInput: { type: 'file', parentPath: '/repo', depth: 0 },
      moveSelection,
      scrollToIndex
    })
    const inlineEvent = dispatchKey(buttons[0], 'p')
    expect(inlineEvent.defaultPrevented).toBe(false)
    expect(moveSelection).not.toHaveBeenCalled()
    expect(scrollToIndex).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(buttons[0])

    act(() => {
      rerender({ inlineInput: null, moveSelection, scrollToIndex })
    })
    buttons[0].focus()
    expect(dispatchKey(buttons[0], 'p').defaultPrevented).toBe(true)
    expect(moveSelection).toHaveBeenCalledWith('/repo/package.json', 'replace')
    unmount()
  })
})
