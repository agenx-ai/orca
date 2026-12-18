// @vitest-environment happy-dom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import {
  clearActiveWorkspaceFileDragForTest,
  writeWorkspaceFileDragPaths
} from '@/lib/files/drop/workspace-file-drag'
import { useFileExplorerMoveDrop } from '../mutations/useFileExplorerMoveDrop'
import { useFileExplorerInlineInput } from '../mutations/useFileExplorerInlineInput'
import { InlineInputRow } from '../mutations/file-explorer-inline-input-row'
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
  const tempRoots: string[] = []
  const initialStoreState = useAppStore.getInitialState()
  const originalUserAgent = navigator.userAgent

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
    for (const tempRoot of tempRoots.splice(0)) {
      rmSync(tempRoot, { recursive: true, force: true })
    }
    Object.defineProperty(navigator, 'userAgent', {
      value: originalUserAgent,
      configurable: true
    })
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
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
    const onSelect = vi.fn()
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
            onSelect={onSelect}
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
    expect(stickyButton?.hasAttribute('data-file-explorer-row')).toBe(true)

    // Clicking a pinned folder scrolls back to its own row and selects that folder.
    await act(async () => {
      stickyButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(scrollToOffset).toHaveBeenCalledWith(8)
    expect(onSelect).toHaveBeenCalledWith(srcFolder)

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

  it('drops a dragged workspace file onto a pinned folder and moves it on disk', async () => {
    const tempRoot = mkdtempSync(join(resolve(process.env.TMPDIR ?? '.tmp'), 'sticky-drop-'))
    tempRoots.push(tempRoot)
    const repoPath = join(tempRoot, 'repo')
    const srcPath = join(repoPath, 'src')
    const sourcePath = join(repoPath, 'a.ts')
    const destPath = join(srcPath, 'a.ts')
    mkdirSync(srcPath, { recursive: true })
    writeFileSync(sourcePath, 'root file')
    writeFileSync(join(srcPath, 'b.ts'), 'child file')

    const folderId = 'folder:folder-1'
    useAppStore.setState({
      settings: getDefaultSettings('/fixture-home'),
      folderWorkspaces: [makeFolderWorkspace({ folderPath: repoPath, executionHostId: 'local' })],
      activeWorktreeId: folderId,
      activeWorkspaceExecutionHostId: 'local'
    })
    vi.stubGlobal('api', {
      fs: {
        rename: vi.fn(async ({ oldPath, newPath }: { oldPath: string; newPath: string }) => {
          renameSync(oldPath, newPath)
          return { ok: true }
        })
      }
    })

    const srcFolder = makeFolder(srcPath, 'src', 'src', 0)
    const rows: TreeNode[] = [
      srcFolder,
      makeFile(join(srcPath, 'b.ts'), 'b.ts', 'src/b.ts', 1),
      makeFile(join(srcPath, 'c.ts'), 'c.ts', 'src/c.ts', 1),
      makeFile(sourcePath, 'a.ts', 'a.ts', 0)
    ]
    const rowProjection = createFileExplorerRowProjection(rows)
    const scrollToOffset = vi.fn()
    const virtualizer = createVirtualizerStub(rows.length, ROW_HEIGHT + 16, scrollToOffset)
    const refreshDir = vi.fn(async () => {})
    const setDropTargetDir = vi.fn()
    let pendingMove: Promise<boolean> | null = null

    function Harness(): React.JSX.Element {
      const moveDrop = useFileExplorerMoveDrop({
        worktreePath: repoPath,
        activeWorktreeId: folderId,
        refreshDir,
        getOperationOwnerForPath: () => ({ kind: 'local' }),
        setDropTargetDir
      })
      const drop: FileExplorerStickyRowDrop = {
        dropTargetDir: null,
        nativeDropTargetDir: null,
        onMoveDrop: (fromPath, destDir) => {
          pendingMove = moveDrop(fromPath, destDir)
        },
        onDragTargetChange: vi.fn(),
        onDragExpandDir: vi.fn(),
        onNativeDragTargetChange: vi.fn(),
        onNativeDragExpandDir: vi.fn()
      }
      const menu: FileExplorerStickyRowMenu = {
        deleteShortcutLabel: 'Del',
        canCollapseFolderSubtree: true,
        canPaste: false,
        selectedPaths: new Set(),
        visibleSelectionCount: 0,
        onContextMenuSelect: vi.fn(),
        onViewFile: vi.fn(),
        onCopyPaths: vi.fn(),
        onCut: vi.fn(),
        onCopy: vi.fn(),
        onPaste: vi.fn(),
        onStartNew: vi.fn(),
        onStartRename: vi.fn(),
        onDuplicate: vi.fn(),
        onAddFolderAsProject: vi.fn(),
        canAddFolderAsProject: () => false,
        onOpenInTerminal: vi.fn(),
        onRequestDelete: vi.fn(),
        onCollapseFolderSubtree: vi.fn(),
        onFindInFolder: vi.fn()
      }
      return (
        <FileExplorerStickyRows
          virtualizer={virtualizer}
          rowProjection={rowProjection}
          inlineInputIndex={-1}
          displayDepthOffset={0}
          drop={drop}
          menu={menu}
          onSelect={vi.fn()}
        />
      )
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(<Harness />)
    })

    const stickyButton = container.querySelector<HTMLButtonElement>(
      `button[data-file-explorer-drop-dir="${srcPath}"]`
    )
    expect(stickyButton).not.toBeNull()

    const dataTransfer = createFakeDataTransfer()
    writeWorkspaceFileDragPaths(dataTransfer, [sourcePath], sourcePath)
    await act(async () => {
      stickyButton?.dispatchEvent(dragEvent('drop', dataTransfer))
      if (!pendingMove) {
        throw new Error('expected sticky drop to start a move')
      }
      await pendingMove
    })

    expect(existsSync(sourcePath)).toBe(false)
    expect(readFileSync(destPath, 'utf-8')).toBe('root file')
    expect(refreshDir).toHaveBeenCalledWith(repoPath)
    expect(refreshDir).toHaveBeenCalledWith(srcPath)
  })

  it('shows the rebound rename shortcut and renames the sticky folder rather than the selected child', async () => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (X11; Linux x86_64)',
      configurable: true
    })
    const tempRoot = mkdtempSync(join(resolve(process.env.TMPDIR ?? '.tmp'), 'sticky-rename-'))
    tempRoots.push(tempRoot)
    const repoPath = join(tempRoot, 'repo')
    const srcPath = join(repoPath, 'src')
    const childPath = join(srcPath, 'b.ts')
    mkdirSync(srcPath, { recursive: true })
    writeFileSync(childPath, 'child file')

    const folderId = 'folder:folder-1'
    useAppStore.setState({
      settings: getDefaultSettings('/fixture-home'),
      folderWorkspaces: [makeFolderWorkspace({ folderPath: repoPath, executionHostId: 'local' })],
      activeWorktreeId: folderId,
      activeWorkspaceExecutionHostId: 'local',
      keybindings: { 'fileExplorer.rename': ['Mod+Alt+R'] }
    })
    vi.stubGlobal('api', {
      fs: {
        rename: vi.fn(async ({ oldPath, newPath }: { oldPath: string; newPath: string }) => {
          renameSync(oldPath, newPath)
          return { ok: true }
        })
      }
    })

    const srcFolder = makeFolder(srcPath, 'src', 'src', 0)
    const rows: TreeNode[] = [
      srcFolder,
      makeFile(childPath, 'b.ts', 'src/b.ts', 1),
      makeFile(join(srcPath, 'c.ts'), 'c.ts', 'src/c.ts', 1),
      makeFile(join(repoPath, 'a.ts'), 'a.ts', 'a.ts', 0)
    ]
    const rowProjection = createFileExplorerRowProjection(rows)
    const scrollToOffset = vi.fn()
    const virtualizer = createVirtualizerStub(rows.length, ROW_HEIGHT + 16, scrollToOffset)
    const refreshDir = vi.fn(async () => {})
    const contextMenuTargets: TreeNode[] = []

    function Harness(): React.JSX.Element {
      const scrollRef = React.useRef<HTMLDivElement>(null)
      const inline = useFileExplorerInlineInput({
        activeWorktreeId: folderId,
        worktreePath: repoPath,
        displayRootPath: repoPath,
        expanded: new Set([srcPath]),
        rowProjection,
        scrollRef,
        refreshDir
      })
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
        canPaste: false,
        selectedPaths: new Set([childPath]),
        visibleSelectionCount: 1,
        onContextMenuSelect: (node) => contextMenuTargets.push(node),
        onViewFile: vi.fn(),
        onCopyPaths: vi.fn(),
        onCut: vi.fn(),
        onCopy: vi.fn(),
        onPaste: vi.fn(),
        onStartNew: vi.fn(),
        onStartRename: inline.startRename,
        onDuplicate: vi.fn(),
        onAddFolderAsProject: vi.fn(),
        canAddFolderAsProject: () => false,
        onOpenInTerminal: vi.fn(),
        onRequestDelete: vi.fn(),
        onCollapseFolderSubtree: vi.fn(),
        onFindInFolder: vi.fn()
      }
      return (
        <>
          <div ref={scrollRef} />
          <FileExplorerStickyRows
            virtualizer={virtualizer}
            rowProjection={rowProjection}
            inlineInputIndex={-1}
            displayDepthOffset={0}
            drop={drop}
            menu={menu}
            onSelect={vi.fn()}
          />
          {inline.inlineInput ? (
            <InlineInputRow
              depth={inline.inlineInput.depth}
              inlineInput={inline.inlineInput}
              onSubmit={inline.handleInlineSubmit}
              onCancel={inline.dismissInlineInput}
            />
          ) : null}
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

    const stickyButton = container.querySelector<HTMLButtonElement>(
      `button[data-file-explorer-drop-dir="${srcPath}"]`
    )
    if (!stickyButton) {
      throw new Error('missing sticky folder button')
    }
    stickyButton.focus()
    expect(document.activeElement).toBe(stickyButton)

    await act(async () => {
      stickyButton.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 12 })
      )
    })
    const renameItem = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
    ).find((item) => (item.textContent ?? '').includes('Rename'))
    if (!renameItem) {
      throw new Error('missing Rename menu item')
    }
    expect(renameItem.textContent).toContain('Ctrl+Alt+R')
    expect(renameItem.textContent).not.toContain('Enter')
    expect(contextMenuTargets).toEqual([srcFolder])

    await act(async () => {
      renameItem.click()
    })
    const renameInput = await vi.waitFor(() => {
      const input = document.querySelector<HTMLInputElement>('input[aria-label="Rename"]')
      if (!input) {
        throw new Error('missing inline rename input')
      }
      return input
    })
    expect(renameInput.value).toBe('src')
    await vi.waitFor(() => expect(document.activeElement).toBe(renameInput))

    renameInput.value = 'renamed'
    await act(async () => {
      renameInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      )
    })
    await vi.waitFor(() => expect(existsSync(join(repoPath, 'renamed', 'b.ts'))).toBe(true))
    expect(existsSync(srcPath)).toBe(false)
    expect(readFileSync(join(repoPath, 'renamed', 'b.ts'), 'utf-8')).toBe('child file')
    expect(refreshDir).toHaveBeenCalledWith(repoPath)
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
