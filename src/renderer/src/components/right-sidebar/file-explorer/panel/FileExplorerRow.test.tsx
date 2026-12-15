// @vitest-environment happy-dom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { InlineInputRow, type InlineInput } from '../mutations/file-explorer-inline-input-row'
import type { TreeNode } from '../tree/file-explorer-types'
import { FileExplorerBackgroundMenu } from './FileExplorerBackgroundMenu'
import { FileExplorerRow, type FileExplorerRowProps } from './FileExplorerRow'
import { useFileExplorerBackgroundMenu } from './use-file-explorer-background-menu'

vi.mock('../../../file-actions/OpenInContextSubmenu', () => ({
  OpenInContextSubmenu: () => null
}))

function makeNode(
  overrides: Partial<TreeNode> & Pick<TreeNode, 'name' | 'path' | 'relativePath'>
): TreeNode {
  return {
    isDirectory: false,
    isSymlink: false,
    depth: 0,
    ...overrides
  }
}

function makeRowProps(
  node: TreeNode,
  overrides: Partial<FileExplorerRowProps> = {}
): FileExplorerRowProps {
  return {
    node,
    isExpanded: false,
    isLoading: false,
    isSelected: false,
    isFlashing: false,
    selectedPaths: new Set(),
    nodeStatus: null,
    statusColor: null,
    isIgnored: false,
    deleteShortcutLabel: 'Del',
    canOpenInOrcaBrowser: false,
    canCollapseFolderSubtree: true,
    targetDir: node.isDirectory ? node.path : '/repo',
    targetDepth: node.isDirectory ? node.depth + 1 : node.depth,
    selectionSize: 1,
    onClick: vi.fn(),
    onDoubleClick: vi.fn(),
    onViewFile: vi.fn(),
    onContextMenuSelect: vi.fn(),
    onCopyPaths: vi.fn(),
    onCut: vi.fn(),
    onCopy: vi.fn(),
    onPaste: vi.fn(),
    canPaste: true,
    onStartNew: vi.fn(),
    onStartRename: vi.fn(),
    onDuplicate: vi.fn(),
    onAddFolderAsProject: vi.fn(),
    canAddAsProject: () => false,
    onOpenInTerminal: vi.fn(),
    onRequestDelete: vi.fn(),
    onCollapseFolderSubtree: vi.fn(),
    onFindInFolder: vi.fn(),
    onMoveDrop: vi.fn(),
    onDragTargetChange: vi.fn(),
    onDragSourceChange: vi.fn(),
    onDragExpandDir: vi.fn(),
    onNativeDragTargetChange: vi.fn(),
    onNativeDragExpandDir: vi.fn(),
    ...overrides
  }
}

function getMenuItems(): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'))
}

function findMenuItem(label: string): HTMLElement | undefined {
  return getMenuItems().find((el) => el.textContent?.includes(label))
}

describe('FileExplorerRow and background menu interaction', () => {
  const roots: Root[] = []

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  })

  afterEach(async () => {
    while (roots.length > 0) {
      const root = roots.pop()
      await act(async () => {
        root?.unmount()
      })
    }
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
  })

  it('opens the row menu on file right-click and the background menu on blank space right-click', async () => {
    const fileNode = makeNode({
      name: 'index.ts',
      path: '/repo/index.ts',
      relativePath: 'index.ts'
    })
    const onContextMenuSelect = vi.fn()
    const onStartRename = vi.fn()
    const onRowDoubleClick = vi.fn()
    const onBackgroundStartNew = vi.fn()
    let latestBgMenuOpen = false

    function Harness(): React.JSX.Element {
      const {
        bgMenuOpen,
        setBgMenuOpen,
        bgMenuPoint,
        handleExplorerBackgroundContextMenuCapture,
        handleExplorerBackgroundDoubleClick
      } = useFileExplorerBackgroundMenu({
        worktreePath: '/repo',
        inlineInput: null,
        startNew: onBackgroundStartNew
      })
      latestBgMenuOpen = bgMenuOpen

      return (
        <TooltipProvider>
          <div
            data-testid="explorer-viewport"
            onContextMenuCapture={handleExplorerBackgroundContextMenuCapture}
            onDoubleClick={handleExplorerBackgroundDoubleClick}
          >
            <FileExplorerRow
              {...makeRowProps(fileNode, {
                onContextMenuSelect,
                onStartRename,
                onDoubleClick: onRowDoubleClick
              })}
            />
            <div data-testid="explorer-blank-space" />
          </div>
          <FileExplorerBackgroundMenu
            open={bgMenuOpen}
            onOpenChange={setBgMenuOpen}
            point={bgMenuPoint}
            worktreePath="/repo"
            onStartNew={onBackgroundStartNew}
            canPaste
            onPaste={vi.fn()}
          />
        </TooltipProvider>
      )
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(<Harness />)
    })

    const rowButton = container.querySelector<HTMLButtonElement>('button[data-file-explorer-row]')
    const blankSpace = container.querySelector<HTMLDivElement>(
      '[data-testid="explorer-blank-space"]'
    )
    expect(rowButton).not.toBeNull()
    expect(blankSpace).not.toBeNull()
    // Outer TooltipTrigger overwrites data-slot on the shared button; row detection must not depend on it.
    expect(rowButton?.getAttribute('data-slot')).toBe('tooltip-trigger')

    // Double-clicking a file row invokes row double-click and must not trigger background New File.
    await act(async () => {
      rowButton?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(onRowDoubleClick).toHaveBeenCalledTimes(1)
    expect(onBackgroundStartNew).not.toHaveBeenCalled()

    // Double-clicking blank space still triggers background New File.
    await act(async () => {
      blankSpace?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(onBackgroundStartNew).toHaveBeenCalledWith('file', '/repo', 0)

    // Right-clicking a file row opens the row context menu (with Rename), not the background menu.
    await act(async () => {
      rowButton?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 16 })
      )
    })
    expect(latestBgMenuOpen).toBe(false)
    expect(onContextMenuSelect).toHaveBeenCalledWith(fileNode)
    const renameItem = findMenuItem('Rename')
    expect(renameItem).toBeDefined()
    await act(async () => {
      renameItem?.click()
    })
    expect(onStartRename).toHaveBeenCalledWith(fileNode)

    // Right-clicking blank space still opens the background menu (New File / New Folder / Paste, no Rename).
    await act(async () => {
      blankSpace?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 80 })
      )
    })
    expect(latestBgMenuOpen).toBe(true)
    expect(findMenuItem('New File')).toBeDefined()
    expect(findMenuItem('New Folder')).toBeDefined()
    expect(findMenuItem('Paste')).toBeDefined()
    expect(findMenuItem('Rename')).toBeUndefined()
  })

  it('targets the right-clicked compact folder segment without opening the background menu', async () => {
    const parentSegment = makeNode({
      name: 'src',
      path: '/repo/src',
      relativePath: 'src',
      isDirectory: true
    })
    const leafSegment = makeNode({
      name: 'utils',
      path: '/repo/src/utils',
      relativePath: 'src/utils',
      isDirectory: true
    })
    const compactFolderNode = makeNode({
      name: 'utils',
      path: '/repo/src/utils',
      relativePath: 'src/utils',
      isDirectory: true,
      compactSegments: [parentSegment, leafSegment]
    })

    const onContextMenuSelect = vi.fn()
    const onStartRename = vi.fn()
    const onBackgroundStartNew = vi.fn()
    let latestBgMenuOpen = false

    function Harness(): React.JSX.Element {
      const {
        bgMenuOpen,
        setBgMenuOpen,
        bgMenuPoint,
        handleExplorerBackgroundContextMenuCapture,
        handleExplorerBackgroundDoubleClick
      } = useFileExplorerBackgroundMenu({
        worktreePath: '/repo',
        inlineInput: null,
        startNew: onBackgroundStartNew
      })
      latestBgMenuOpen = bgMenuOpen

      return (
        <TooltipProvider>
          <div
            onContextMenuCapture={handleExplorerBackgroundContextMenuCapture}
            onDoubleClick={handleExplorerBackgroundDoubleClick}
          >
            <FileExplorerRow
              {...makeRowProps(compactFolderNode, {
                onContextMenuSelect,
                onStartRename
              })}
            />
          </div>
          <FileExplorerBackgroundMenu
            open={bgMenuOpen}
            onOpenChange={setBgMenuOpen}
            point={bgMenuPoint}
            worktreePath="/repo"
            onStartNew={onBackgroundStartNew}
          />
        </TooltipProvider>
      )
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(<Harness />)
    })

    const segmentEl = container.querySelector<HTMLElement>(
      '[data-file-explorer-drop-dir="/repo/src"]'
    )
    expect(segmentEl).not.toBeNull()
    await act(async () => {
      segmentEl?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 16, clientY: 12 })
      )
    })
    expect(latestBgMenuOpen).toBe(false)
    expect(onContextMenuSelect).toHaveBeenCalledWith(parentSegment)
    const renameItem = findMenuItem('Rename')
    expect(renameItem).toBeDefined()
    await act(async () => {
      renameItem?.click()
    })
    expect(onStartRename).toHaveBeenCalledWith(parentSegment)
  })

  it('does not intercept right-click on an inline input row', async () => {
    const inlineInput: InlineInput = {
      parentPath: '/repo',
      type: 'rename',
      depth: 0,
      existingName: 'index.ts',
      existingPath: '/repo/index.ts'
    }
    const onBackgroundStartNew = vi.fn()
    let latestBgMenuOpen = false

    function Harness(): React.JSX.Element {
      const {
        bgMenuOpen,
        setBgMenuOpen,
        bgMenuPoint,
        handleExplorerBackgroundContextMenuCapture,
        handleExplorerBackgroundDoubleClick
      } = useFileExplorerBackgroundMenu({
        worktreePath: '/repo',
        inlineInput,
        startNew: onBackgroundStartNew
      })
      latestBgMenuOpen = bgMenuOpen

      return (
        <>
          <div
            onContextMenuCapture={handleExplorerBackgroundContextMenuCapture}
            onDoubleClick={handleExplorerBackgroundDoubleClick}
          >
            <InlineInputRow
              depth={0}
              inlineInput={inlineInput}
              onSubmit={vi.fn()}
              onCancel={vi.fn()}
            />
          </div>
          <FileExplorerBackgroundMenu
            open={bgMenuOpen}
            onOpenChange={setBgMenuOpen}
            point={bgMenuPoint}
            worktreePath="/repo"
            onStartNew={onBackgroundStartNew}
          />
        </>
      )
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(<Harness />)
    })

    const inputEl = container.querySelector<HTMLInputElement>('input')
    expect(inputEl).not.toBeNull()
    const inputContextEvent = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 24,
      clientY: 40
    })
    await act(async () => {
      inputEl?.dispatchEvent(inputContextEvent)
    })
    expect(inputContextEvent.defaultPrevented).toBe(false)
    expect(latestBgMenuOpen).toBe(false)
  })

  it('opens row tooltip on pointer hover but not on keyboard focus', async () => {
    const fileNode = makeNode({
      name: 'index.ts',
      path: '/repo/src/index.ts',
      relativePath: 'src/index.ts'
    })
    const hoverStat = {
      get: vi.fn(() => null),
      load: vi.fn(async () => null),
      subscribeInvalidation: vi.fn(() => () => {})
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(
        <TooltipProvider delayDuration={0}>
          <FileExplorerRow {...makeRowProps(fileNode, { hoverStat })} />
        </TooltipProvider>
      )
    })

    const rowButton = container.querySelector<HTMLButtonElement>('button[data-file-explorer-row]')
    expect(rowButton).not.toBeNull()

    // Keyboard focus (including focus after arrow-key navigation) must not pop the cursor tooltip.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      rowButton?.focus()
    })
    expect(document.body.querySelector('[data-cursor-tooltip]')).toBeNull()
    expect(hoverStat.load).not.toHaveBeenCalled()

    // Pointer hover still opens the tooltip and loads hover stat.
    await act(async () => {
      rowButton?.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          pointerType: 'mouse',
          clientX: 40,
          clientY: 24
        })
      )
    })
    await vi.waitFor(() => {
      expect(document.body.querySelector('[data-cursor-tooltip]')).not.toBeNull()
    })
    expect(document.body.querySelector('[data-cursor-tooltip]')?.textContent).toContain(
      'src/index.ts'
    )
    expect(hoverStat.load).toHaveBeenCalledTimes(1)
  })
})
