// @vitest-environment happy-dom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import {
  FileExplorerStickyRows,
  type FileExplorerStickyRowDrop,
  type FileExplorerStickyRowMenu,
  type FileExplorerStickyRowsVirtualizer
} from './FileExplorerStickyRows'
import { useFileExplorerBackgroundMenu } from './use-file-explorer-background-menu'

vi.mock('../../../file-actions/OpenInContextSubmenu', () => ({
  OpenInContextSubmenu: () => null
}))

const ROW_HEIGHT = 26

function makeFolder(path: string, name: string, relativePath: string, depth: number): TreeNode {
  return {
    name,
    path,
    relativePath,
    isDirectory: true,
    isSymlink: false,
    depth
  }
}

function makeFile(path: string, name: string, relativePath: string, depth: number): TreeNode {
  return {
    name,
    path,
    relativePath,
    isDirectory: false,
    isSymlink: false,
    depth
  }
}

function createVirtualizerStub(
  rowCount: number,
  scrollOffset: number,
  scrollToOffset: (offset: number) => void
): FileExplorerStickyRowsVirtualizer {
  const measurementsCache = Array.from({ length: rowCount }, (_, index) => ({
    key: index,
    index,
    start: index * ROW_HEIGHT,
    end: (index + 1) * ROW_HEIGHT,
    size: ROW_HEIGHT,
    lane: 0
  }))
  return {
    measurementsCache,
    scrollOffset,
    getVirtualItemForOffset: (offset) => {
      const index = Math.floor(offset / ROW_HEIGHT)
      return measurementsCache[index]
    },
    scrollToOffset
  }
}

describe('FileExplorerStickyRows context menu', () => {
  const roots: Root[] = []

  afterEach(async () => {
    while (roots.length > 0) {
      const root = roots.pop()
      await act(async () => {
        root?.unmount()
      })
    }
    document.body.innerHTML = ''
  })

  it('opens the pinned folder row context menu instead of the explorer background menu', async () => {
    const srcFolder = makeFolder('/repo/src', 'src', 'src', 0)
    const rows: TreeNode[] = [
      srcFolder,
      makeFile('/repo/src/a.ts', 'a.ts', 'src/a.ts', 1),
      makeFile('/repo/src/b.ts', 'b.ts', 'src/b.ts', 1),
      makeFile('/repo/src/c.ts', 'c.ts', 'src/c.ts', 1)
    ]
    const rowProjection = createFileExplorerRowProjection(rows)
    const scrollToOffset = vi.fn()
    // Scroll past row 0 (src) + top padding (8) so `src` is pinned as a sticky row.
    const virtualizer = createVirtualizerStub(rows.length, ROW_HEIGHT + 16, scrollToOffset)

    const onContextMenuSelect = vi.fn()
    const onStartNew = vi.fn()
    const onPaste = vi.fn()
    const onStartRename = vi.fn()
    const onBackgroundStartNew = vi.fn()
    let latestBgMenuOpen = false

    const drop: FileExplorerStickyRowDrop = {
      dropTargetDir: null,
      nativeDropTargetDir: null,
      onMoveDrop: vi.fn(),
      onDragTargetChange: vi.fn(),
      onDragExpandDir: vi.fn(),
      onNativeDragTargetChange: vi.fn(),
      onNativeDragExpandDir: vi.fn()
    }
    const menu: FileExplorerStickyRowMenu = {
      deleteShortcutLabel: 'Del',
      canCollapseFolderSubtree: true,
      canPaste: true,
      selectedPaths: new Set(),
      visibleSelectionCount: 0,
      onContextMenuSelect,
      onViewFile: vi.fn(),
      onCopyPaths: vi.fn(),
      onCut: vi.fn(),
      onCopy: vi.fn(),
      onPaste,
      onStartNew,
      onStartRename,
      onDuplicate: vi.fn(),
      onAddFolderAsProject: vi.fn(),
      canAddFolderAsProject: () => false,
      onOpenInTerminal: vi.fn(),
      onRequestDelete: vi.fn(),
      onCollapseFolderSubtree: vi.fn(),
      onFindInFolder: vi.fn()
    }

    function Harness(): React.JSX.Element {
      const {
        bgMenuOpen,
        handleExplorerBackgroundContextMenuCapture,
        handleExplorerBackgroundDoubleClick
      } = useFileExplorerBackgroundMenu({
        worktreePath: '/repo',
        inlineInput: null,
        startNew: onBackgroundStartNew
      })
      latestBgMenuOpen = bgMenuOpen
      return (
        <div
          data-testid="explorer-scroll"
          onContextMenuCapture={handleExplorerBackgroundContextMenuCapture}
          onDoubleClick={handleExplorerBackgroundDoubleClick}
        >
          <FileExplorerStickyRows
            virtualizer={virtualizer}
            rowProjection={rowProjection}
            inlineInputIndex={-1}
            displayDepthOffset={0}
            drop={drop}
            menu={menu}
            onSelect={vi.fn()}
          />
        </div>
      )
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(<Harness />)
    })

    const stickyButton = container.querySelector('button[data-file-explorer-drop-dir="/repo/src"]')
    expect(stickyButton).not.toBeNull()
    expect(stickyButton?.getAttribute('data-slot')).toBe('context-menu-trigger')

    // Double-clicking a sticky row must not trigger background root New File.
    await act(async () => {
      stickyButton?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(onBackgroundStartNew).not.toHaveBeenCalled()

    // Right-clicking a sticky row opens its folder menu and does NOT open the background menu.
    await act(async () => {
      stickyButton?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 12 })
      )
    })
    expect(latestBgMenuOpen).toBe(false)
    expect(onContextMenuSelect).toHaveBeenCalledWith(srcFolder)

    const findMenuItem = (label: string): HTMLElement | undefined =>
      Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((el) =>
        el.textContent?.includes(label)
      )

    const newFileItem = findMenuItem('New File')
    expect(newFileItem).toBeDefined()
    await act(async () => {
      newFileItem?.click()
    })
    expect(onStartNew).toHaveBeenCalledWith('file', '/repo/src', 1)

    // Reopen menu and test Paste targets the pinned folder.
    await act(async () => {
      stickyButton?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 12 })
      )
    })
    const pasteItem = findMenuItem('Paste')
    expect(pasteItem).toBeDefined()
    await act(async () => {
      pasteItem?.click()
    })
    expect(onPaste).toHaveBeenCalledWith(srcFolder)

    // Reopen menu and test Rename scrolls the folder's own row into view before starting rename.
    await act(async () => {
      stickyButton?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 12 })
      )
    })
    const renameItem = findMenuItem('Rename')
    expect(renameItem).toBeDefined()
    await act(async () => {
      renameItem?.click()
    })
    expect(scrollToOffset).toHaveBeenCalledWith(8)
    expect(onStartRename).toHaveBeenCalledWith(srcFolder)
  })
})
