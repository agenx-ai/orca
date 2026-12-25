// @vitest-environment happy-dom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import {
  clearActiveWorkspaceFileDragForTest,
  readWorkspaceFileDragPaths,
  writeWorkspaceFileDragPaths
} from '@/lib/files/drop/workspace-file-drag'
import { InlineInputRow, type InlineInput } from '../mutations/file-explorer-inline-input-row'
import { useFileExplorerHandlers } from '../mutations/useFileExplorerHandlers'
import { createFileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import { useFileExplorerCompactExpansion } from '../tree/use-file-explorer-compact-expansion'
import { FileExplorerBackgroundMenu } from './FileExplorerBackgroundMenu'
import { FileExplorerRow, type FileExplorerRowProps } from './FileExplorerRow'
import { useFileExplorerBackgroundMenu } from './use-file-explorer-background-menu'

const initialStoreState = useAppStore.getInitialState()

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
    clearActiveWorkspaceFileDragForTest()
    useAppStore.setState(initialStoreState, true)
    vi.restoreAllMocks()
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

  it('selects each compact segment independently and marks only the selected segment', async () => {
    const first = makeNode({
      name: 'src',
      path: '/repo/src',
      relativePath: 'src',
      isDirectory: true
    })
    const middle = makeNode({
      name: 'utils',
      path: '/repo/src/utils',
      relativePath: 'src/utils',
      isDirectory: true
    })
    const last = makeNode({
      name: 'helpers',
      path: '/repo/src/utils/helpers',
      relativePath: 'src/utils/helpers',
      isDirectory: true
    })
    const compactNode = makeNode({
      name: 'helpers',
      path: '/repo/src/utils/helpers',
      relativePath: 'src/utils/helpers',
      isDirectory: true,
      depth: 2,
      compactSegments: [first, middle, last]
    })
    const onSelectSegment = vi.fn()

    function Harness(): React.JSX.Element {
      const [selectedPath, setSelectedPath] = React.useState<string | null>(null)
      const rowPaths = compactNode.compactSegments?.map((segment) => segment.path) ?? []
      const selectedRowPath =
        selectedPath !== null && rowPaths.includes(selectedPath) ? selectedPath : undefined
      return (
        <TooltipProvider>
          <FileExplorerRow
            {...makeRowProps(compactNode, {
              isSelected: selectedRowPath !== undefined,
              selectedSegmentPath: selectedRowPath ?? null,
              onSelectSegment: (segment) => {
                onSelectSegment(segment)
                setSelectedPath(segment.path)
              }
            })}
          />
          <output data-testid="selected-segment">{selectedPath ?? ''}</output>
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
    expect(rowButton).not.toBeNull()
    const segmentElements = [first, middle, last].map((segment) =>
      container.querySelector<HTMLElement>(
        `button[data-file-explorer-row] span[data-file-explorer-drop-dir="${segment.path}"]`
      )
    )
    for (const element of segmentElements) {
      expect(element).not.toBeNull()
    }
    rowButton?.focus()
    expect(document.activeElement).toBe(rowButton)

    for (const [index, segment] of [first, middle, last].entries()) {
      await act(async () => {
        segmentElements[index]?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      expect(onSelectSegment).toHaveBeenLastCalledWith(segment)
      expect(container.querySelector('[data-testid="selected-segment"]')?.textContent).toBe(
        segment.path
      )
      expect(rowButton?.getAttribute('data-selected')).toBe('true')
      expect(segmentElements.map((element) => element?.classList.contains('underline'))).toEqual(
        [first, middle, last].map((candidate) => candidate.path === segment.path)
      )
      expect(document.activeElement).toBe(rowButton)
    }
  })

  it('expands and collapses the whole compact row from a click on any segment', async () => {
    const segments = ['src', 'src/utils', 'src/utils/helpers'].map((relativePath) =>
      makeNode({
        name: relativePath.split('/').at(-1) ?? relativePath,
        path: `/repo/${relativePath}`,
        relativePath,
        isDirectory: true
      })
    )
    const paths = segments.map((segment) => segment.path)
    const compactNode = { ...segments[2], compactSegments: segments }
    const projection = createFileExplorerRowProjection([compactNode])
    const expandedPaths = (): string[] => [
      ...(useAppStore.getState().expandedDirs['wt-1'] ?? new Set<string>())
    ]
    useAppStore.setState({ expandedDirs: {} })

    function Harness(): React.JSX.Element {
      const expanded = useAppStore((state) => state.expandedDirs['wt-1']) ?? new Set<string>()
      const toggleDir = useFileExplorerCompactExpansion('wt-1', projection, expanded, null)
      const { handleClick } = useFileExplorerHandlers({
        activeWorktreeId: 'wt-1',
        openFile: () => '',
        makePreviewFilePermanent: () => {},
        toggleDir,
        loadDir: async () => true,
        statPath: async () => ({ isDirectory: true }),
        markPathAsDirectory: () => {},
        setSelectedPath: () => {}
      })
      return (
        <TooltipProvider>
          <FileExplorerRow
            {...makeRowProps(compactNode, { onClick: () => handleClick(compactNode) })}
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

    for (const path of paths) {
      const segment = container.querySelector<HTMLElement>(
        `button[data-file-explorer-row] span[data-file-explorer-drop-dir="${path}"]`
      )
      await act(async () => segment?.click())
      expect(expandedPaths().sort()).toEqual([...paths].sort())
      await act(async () => segment?.click())
      expect(expandedPaths()).toEqual([])
    }
  })

  it('indents each level by 8px', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(
        <TooltipProvider>
          {[0, 1, 2].map((depth) => (
            <FileExplorerRow
              key={depth}
              {...makeRowProps(
                makeNode({
                  name: `f${depth}`,
                  path: `/repo/f${depth}`,
                  relativePath: `f${depth}`,
                  depth
                })
              )}
            />
          ))}
        </TooltipProvider>
      )
    })
    const rows = container.querySelectorAll<HTMLElement>('button[data-file-explorer-row]')
    expect([...rows].map((row) => row.style.paddingLeft)).toEqual(['8px', '16px', '24px'])
  })

  it('targets the middle compact segment for commands and both drag directions', async () => {
    const first = makeNode({
      name: 'src',
      path: '/repo/src',
      relativePath: 'src',
      isDirectory: true
    })
    const middle = makeNode({
      name: 'utils',
      path: '/repo/src/utils',
      relativePath: 'src/utils',
      isDirectory: true
    })
    const last = makeNode({
      name: 'helpers',
      path: '/repo/src/utils/helpers',
      relativePath: 'src/utils/helpers',
      isDirectory: true
    })
    const compactNode = makeNode({
      name: 'helpers',
      path: '/repo/src/utils/helpers',
      relativePath: 'src/utils/helpers',
      isDirectory: true,
      depth: 2,
      compactSegments: [first, middle, last]
    })
    const onContextMenuSelect = vi.fn()
    const onStartRename = vi.fn()
    const onStartNew = vi.fn()
    const onPaste = vi.fn()
    const onMoveDrop = vi.fn()
    const onDragSourceChange = vi.fn()

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(
        <TooltipProvider>
          <FileExplorerRow
            {...makeRowProps(compactNode, {
              onContextMenuSelect,
              onStartRename,
              onStartNew,
              onPaste,
              onMoveDrop,
              onDragSourceChange
            })}
          />
        </TooltipProvider>
      )
    })

    const middleElement = container.querySelector<HTMLElement>(
      `button[data-file-explorer-row] span[data-file-explorer-drop-dir="${middle.path}"]`
    )
    const rowButton = container.querySelector<HTMLButtonElement>('button[data-file-explorer-row]')
    expect(middleElement).not.toBeNull()
    expect(rowButton).not.toBeNull()

    const rightClickMiddle = async (): Promise<void> => {
      await act(async () => {
        middleElement?.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: 16,
            clientY: 12
          })
        )
      })
    }

    await rightClickMiddle()
    expect(onContextMenuSelect).toHaveBeenLastCalledWith(middle)
    const renameItem = findMenuItem('Rename')
    expect(renameItem).toBeDefined()
    await act(async () => {
      renameItem?.click()
    })
    expect(onStartRename).toHaveBeenCalledWith(middle)

    await rightClickMiddle()
    const pasteItem = findMenuItem('Paste')
    expect(pasteItem).toBeDefined()
    await act(async () => {
      pasteItem?.click()
    })
    expect(onPaste).toHaveBeenCalledWith(middle)

    await rightClickMiddle()
    const newFileItem = findMenuItem('New File')
    expect(newFileItem).toBeDefined()
    await act(async () => {
      newFileItem?.click()
    })
    expect(onStartNew).toHaveBeenCalledWith('file', middle.path, 3)

    const dragData = createFakeDataTransfer()
    await act(async () => {
      middleElement?.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })
      )
      if (rowButton) {
        rowButton.dispatchEvent(dragEvent('dragstart', dragData))
      }
    })
    expect(onDragSourceChange).toHaveBeenLastCalledWith(middle.path)
    expect(readWorkspaceFileDragPaths(dragData)).toMatchObject({
      status: 'accepted',
      paths: [middle.path]
    })

    const dropData = createFakeDataTransfer()
    writeWorkspaceFileDragPaths(dropData, ['/repo/src/index.ts'], '/repo/src/index.ts')
    await act(async () => {
      middleElement?.dispatchEvent(dragEvent('drop', dropData))
    })
    expect(onMoveDrop).toHaveBeenCalledWith('/repo/src/index.ts', middle.path)
  })

  it('moves only the outer folder when a drop also carries paths inside it', async () => {
    const onMoveDrop = vi.fn()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(
        <TooltipProvider>
          <FileExplorerRow
            {...makeRowProps(
              makeNode({
                name: 'dest',
                path: '/repo/dest',
                relativePath: 'dest',
                isDirectory: true
              }),
              { onMoveDrop }
            )}
          />
        </TooltipProvider>
      )
    })

    const dropData = createFakeDataTransfer()
    writeWorkspaceFileDragPaths(
      dropData,
      ['/repo/src/utils/a.ts', '/repo/src', '/repo/src/utils', '/repo/src-other/b.ts'],
      '/repo/src'
    )
    await act(async () => {
      container
        .querySelector('button[data-file-explorer-row]')
        ?.dispatchEvent(dragEvent('drop', dropData))
    })
    // The sibling shares the folder's name prefix but is not inside it.
    expect(onMoveDrop.mock.calls).toEqual([
      ['/repo/src', '/repo/dest'],
      ['/repo/src-other/b.ts', '/repo/dest']
    ])
  })
})

function createFakeDataTransfer() {
  const store = new Map<string, string>()
  return {
    effectAllowed: 'none',
    dropEffect: 'none',
    get types() {
      return [...store.keys()]
    },
    setData: (type: string, value: string) => {
      store.set(type, value)
    },
    getData: (type: string) => store.get(type) ?? '',
    setDragImage: vi.fn()
  }
}

function dragEvent(type: string, dataTransfer: ReturnType<typeof createFakeDataTransfer>): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
  return event
}
