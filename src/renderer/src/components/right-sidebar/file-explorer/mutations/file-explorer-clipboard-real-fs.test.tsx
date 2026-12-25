// @vitest-environment happy-dom
import React, { act, useCallback, useMemo, useRef, useState } from 'react'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { useFileExplorerKeys } from '../selection/useFileExplorerKeys'
import { createFileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import { FileExplorerRow } from '../panel/FileExplorerRow'
import { useFileExplorerClipboardCommands } from './use-file-explorer-clipboard-commands'
import { useFileExplorerMoveDrop } from './useFileExplorerMoveDrop'
import { clearFileExplorerUndoHistory } from './fileExplorerUndoRedo'

const WORKTREE_ID = 'folder:folder-1'
const initialStoreState = useAppStore.getInitialState()
const originalUserAgent = navigator.userAgent
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
const tempRoots: string[] = []
const confirmDialog = async (): Promise<boolean> => true

function setUserAgent(value: string): void {
  Object.defineProperty(navigator, 'userAgent', { value, configurable: true })
}

function makeNode(repoPath: string, name: string, isDirectory: boolean): TreeNode {
  const path = join(repoPath, name)
  return {
    name,
    path,
    relativePath: name,
    isDirectory,
    isSymlink: false,
    depth: 0,
    operationOwner: { kind: 'local' }
  }
}

function installRealFsApi(): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      fs: {
        readDir: async ({ dirPath }: { dirPath: string }) =>
          readdirSync(dirPath, { withFileTypes: true }).map((entry) => ({
            name: entry.name,
            isDirectory: entry.isDirectory(),
            isSymlink: entry.isSymbolicLink()
          })),
        pathExists: async ({ filePath }: { filePath: string }) => existsSync(filePath),
        copy: async ({
          sourcePath,
          destinationPath
        }: {
          sourcePath: string
          destinationPath: string
        }) => {
          copyFileSync(sourcePath, destinationPath)
        },
        createDir: async ({ dirPath }: { dirPath: string }) => {
          mkdirSync(dirPath, { recursive: true })
        },
        createFile: async ({ filePath }: { filePath: string }) => {
          writeFileSync(filePath, '')
        },
        deletePath: async ({
          targetPath,
          recursive
        }: {
          targetPath: string
          recursive?: boolean
        }) => {
          rmSync(targetPath, { recursive: Boolean(recursive), force: true })
        },
        rename: async ({ oldPath, newPath }: { oldPath: string; newPath: string }) => {
          renameSync(oldPath, newPath)
          return { ok: true }
        },
        stat: async ({ filePath }: { filePath: string }) => {
          const stat = statSync(filePath)
          return {
            isDirectory: stat.isDirectory(),
            isSymlink: stat.isSymbolicLink(),
            size: stat.size,
            mtime: stat.mtimeMs
          }
        }
      },
      ui: {
        writeClipboardFile: async () => ({ ok: true })
      }
    }
  })
}

function ClipboardHarness({
  repoPath,
  rows
}: {
  repoPath: string
  rows: TreeNode[]
}): React.JSX.Element {
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set())
  const containerRef = useRef<HTMLDivElement>(null)
  const treeRef = useRef<HTMLDivElement>(null)
  const rowProjection = useMemo(() => createFileExplorerRowProjection(rows), [rows])
  const expandedPaths = useMemo(() => new Set<string>(), [])
  const refreshDir = useCallback(async () => {}, [])
  const moveDrop = useFileExplorerMoveDrop({
    worktreePath: repoPath,
    activeWorktreeId: WORKTREE_ID,
    refreshDir,
    getOperationOwnerForPath: () => ({ kind: 'local' }),
    setDropTargetDir: () => {}
  })
  const clipboard = useFileExplorerClipboardCommands({
    activeWorktreeId: WORKTREE_ID,
    worktreePath: repoPath,
    displayRootPath: repoPath,
    connectionId: null,
    operationOwner: { kind: 'local' },
    rowProjection,
    selectedPaths,
    expanded: expandedPaths,
    refreshDir,
    setSelectedPath: (path) => setSelectedPaths(path ? new Set([path]) : new Set()),
    moveDrop
  })
  const selectedNode = rows.find((node) => selectedPaths.has(node.path)) ?? null
  useFileExplorerKeys({
    containerRef,
    treeRef,
    rowProjection,
    expandedPaths,
    canToggleDirectories: true,
    inlineInput: null,
    selectedPaths,
    selectedNode,
    activateNode: () => {},
    moveSelection: () => {},
    toggleDir: () => {},
    startRename: () => {},
    requestDelete: () => {},
    requestDeleteAll: () => {},
    scrollToIndex: () => {},
    activeWorktreeId: WORKTREE_ID,
    pathOwner: 'unresolved',
    clipboard
  })

  return (
    <div ref={containerRef} data-orca-explorer-shell="">
      <div ref={treeRef} tabIndex={-1}>
        {rows.map((node, index) => (
          <div key={node.path} data-index={index}>
            <FileExplorerRow
              node={node}
              isExpanded={false}
              isLoading={false}
              isSelected={selectedPaths.has(node.path)}
              isCut={clipboard.cutPaths.has(node.path)}
              isFlashing={false}
              selectedPaths={selectedPaths}
              nodeStatus={null}
              statusColor={null}
              isIgnored={false}
              deleteShortcutLabel="Del"
              canOpenInOrcaBrowser={false}
              canCollapseFolderSubtree={false}
              targetDir={repoPath}
              targetDepth={0}
              selectionSize={selectedPaths.has(node.path) ? selectedPaths.size : 1}
              onClick={() => setSelectedPaths(new Set([node.path]))}
              onDoubleClick={() => {}}
              onViewFile={() => {}}
              onContextMenuSelect={(target) => setSelectedPaths(new Set([(target ?? node).path]))}
              onCopyPaths={() => {}}
              onCut={(target) => clipboard.cut(target ?? node)}
              onCopy={(target) => clipboard.copy(target ?? node)}
              onPaste={(target) => clipboard.paste(target ?? node)}
              canPaste={clipboard.canPaste}
              onStartNew={() => {}}
              onStartRename={() => {}}
              onDuplicate={() => {}}
              onAddFolderAsProject={() => {}}
              canAddAsProject={() => false}
              onOpenInTerminal={() => {}}
              onRequestDelete={() => {}}
              onCollapseFolderSubtree={() => {}}
              onFindInFolder={() => {}}
              onMoveDrop={() => {}}
              onDragTargetChange={() => {}}
              onDragSourceChange={() => {}}
              onDragExpandDir={() => {}}
              onNativeDragTargetChange={() => {}}
              onNativeDragExpandDir={() => {}}
            />
          </div>
        ))}
      </div>
    </div>
  )
}

function renderHarness(repoPath: string, rows: TreeNode[]): void {
  render(
    <ConfirmationDialogContext.Provider value={confirmDialog}>
      <TooltipProvider>
        <ClipboardHarness repoPath={repoPath} rows={rows} />
      </TooltipProvider>
    </ConfirmationDialogContext.Provider>
  )
}

function focusRow(name: string): void {
  const button = screen.getByRole('button', { name })
  act(() => {
    button.focus()
  })
  expect(document.activeElement).toBe(button)
}

async function openMenuItem(rowName: string, label: string): Promise<HTMLElement> {
  const button = screen.getByRole('button', { name: rowName })
  fireEvent.contextMenu(button, { button: 2, clientX: 12, clientY: 12 })
  const menu = await screen.findByRole('menu')
  const item = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((entry) =>
    (entry.textContent ?? '').includes(label)
  )
  if (!item) {
    throw new Error(`missing ${label} menu item`)
  }
  return item
}

describe('file explorer real directory clipboard operations', () => {
  let repoPath: string
  let rows: TreeNode[]

  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    clearFileExplorerUndoHistory()
    setUserAgent('Mozilla/5.0 (X11; Linux x86_64)')
    const tempRoot = mkdtempSync(join(resolve(process.env.TMPDIR ?? '.tmp'), 'explorer-clip-'))
    tempRoots.push(tempRoot)
    repoPath = join(tempRoot, 'repo')
    mkdirSync(join(repoPath, 'copyTarget'), { recursive: true })
    mkdirSync(join(repoPath, 'moveTarget'), { recursive: true })
    mkdirSync(join(repoPath, 'menuCopyTarget'), { recursive: true })
    mkdirSync(join(repoPath, 'menuMoveTarget'), { recursive: true })
    mkdirSync(join(repoPath, 'treeSrc', 'nested'), { recursive: true })
    mkdirSync(join(repoPath, 'menuTreeSrc'), { recursive: true })
    writeFileSync(join(repoPath, 'alpha.txt'), 'alpha')
    writeFileSync(join(repoPath, 'beta.txt'), 'beta')
    writeFileSync(join(repoPath, 'gamma.txt'), 'gamma')
    writeFileSync(join(repoPath, 'delta.txt'), 'delta')
    writeFileSync(join(repoPath, 'treeSrc', 'nested', 'leaf.txt'), 'leaf')
    writeFileSync(join(repoPath, 'menuTreeSrc', 'leaf.txt'), 'menu leaf')

    rows = [
      makeNode(repoPath, 'copyTarget', true),
      makeNode(repoPath, 'moveTarget', true),
      makeNode(repoPath, 'menuCopyTarget', true),
      makeNode(repoPath, 'menuMoveTarget', true),
      makeNode(repoPath, 'treeSrc', true),
      makeNode(repoPath, 'menuTreeSrc', true),
      makeNode(repoPath, 'alpha.txt', false),
      makeNode(repoPath, 'beta.txt', false),
      makeNode(repoPath, 'gamma.txt', false),
      makeNode(repoPath, 'delta.txt', false)
    ]

    installRealFsApi()
    useAppStore.setState({
      settings: {
        ...getDefaultSettings('/fixture-home'),
        terminalShortcutPolicy: 'orca-first'
      },
      folderWorkspaces: [makeFolderWorkspace({ folderPath: repoPath, executionHostId: 'local' })],
      activeWorktreeId: WORKTREE_ID,
      activeWorkspaceExecutionHostId: 'local',
      rightSidebarOpen: true,
      rightSidebarTab: 'explorer',
      rightSidebarExplorerView: 'files',
      keybindings: {}
    })
  })

  afterEach(() => {
    cleanup()
    clearFileExplorerUndoHistory()
    useAppStore.setState(initialStoreState, true)
    setUserAgent(originalUserAgent)
    if (originalApiDescriptor) {
      Object.defineProperty(window, 'api', originalApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
    for (const tempRoot of tempRoots.splice(0)) {
      rmSync(tempRoot, { recursive: true, force: true })
    }
    vi.restoreAllMocks()
  })

  it('copies and cuts files and folders with Ctrl+X, Ctrl+C, and Ctrl+V', async () => {
    renderHarness(repoPath, rows)

    focusRow('alpha.txt')
    const copyEvent = new KeyboardEvent('keydown', {
      key: 'c',
      code: 'KeyC',
      ctrlKey: true,
      bubbles: true,
      cancelable: true
    })
    act(() => {
      document.activeElement?.dispatchEvent(copyEvent)
    })
    expect(copyEvent.defaultPrevented).toBe(true)
    focusRow('copyTarget')
    act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'v',
          code: 'KeyV',
          ctrlKey: true,
          bubbles: true,
          cancelable: true
        })
      )
    })
    await waitFor(() => expect(existsSync(join(repoPath, 'copyTarget', 'alpha.txt'))).toBe(true))
    expect(readFileSync(join(repoPath, 'copyTarget', 'alpha.txt'), 'utf-8')).toBe('alpha')
    expect(readFileSync(join(repoPath, 'alpha.txt'), 'utf-8')).toBe('alpha')

    focusRow('beta.txt')
    act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'x',
          code: 'KeyX',
          ctrlKey: true,
          bubbles: true,
          cancelable: true
        })
      )
    })
    focusRow('moveTarget')
    act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'v',
          code: 'KeyV',
          ctrlKey: true,
          bubbles: true,
          cancelable: true
        })
      )
    })
    await waitFor(() => expect(existsSync(join(repoPath, 'moveTarget', 'beta.txt'))).toBe(true))
    expect(existsSync(join(repoPath, 'beta.txt'))).toBe(false)
    expect(readFileSync(join(repoPath, 'moveTarget', 'beta.txt'), 'utf-8')).toBe('beta')

    focusRow('treeSrc')
    act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'c',
          code: 'KeyC',
          ctrlKey: true,
          bubbles: true,
          cancelable: true
        })
      )
    })
    focusRow('copyTarget')
    act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'v',
          code: 'KeyV',
          ctrlKey: true,
          bubbles: true,
          cancelable: true
        })
      )
    })
    await waitFor(() =>
      expect(existsSync(join(repoPath, 'copyTarget', 'treeSrc', 'nested', 'leaf.txt'))).toBe(true)
    )
    expect(
      readFileSync(join(repoPath, 'copyTarget', 'treeSrc', 'nested', 'leaf.txt'), 'utf-8')
    ).toBe('leaf')
    expect(readFileSync(join(repoPath, 'treeSrc', 'nested', 'leaf.txt'), 'utf-8')).toBe('leaf')
  })

  it('copies, cuts, and pastes real files and folders through rebound shortcuts', async () => {
    useAppStore.setState({
      keybindings: {
        'fileExplorer.cut': ['Mod+Alt+X'],
        'fileExplorer.copy': ['Mod+Alt+C'],
        'fileExplorer.paste': ['Mod+Alt+V']
      }
    })
    renderHarness(repoPath, rows)
    const dispatchRebound = (rowName: string, key: string, code: string): KeyboardEvent => {
      focusRow(rowName)
      const event = new KeyboardEvent('keydown', {
        key,
        code,
        ctrlKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true
      })
      act(() => {
        document.activeElement?.dispatchEvent(event)
      })
      return event
    }

    expect(dispatchRebound('alpha.txt', 'c', 'KeyC').defaultPrevented).toBe(true)
    expect(dispatchRebound('copyTarget', 'v', 'KeyV').defaultPrevented).toBe(true)
    await waitFor(() => expect(existsSync(join(repoPath, 'copyTarget', 'alpha.txt'))).toBe(true))
    expect(readFileSync(join(repoPath, 'copyTarget', 'alpha.txt'), 'utf-8')).toBe('alpha')

    expect(dispatchRebound('beta.txt', 'x', 'KeyX').defaultPrevented).toBe(true)
    expect(dispatchRebound('moveTarget', 'v', 'KeyV').defaultPrevented).toBe(true)
    await waitFor(() => expect(existsSync(join(repoPath, 'moveTarget', 'beta.txt'))).toBe(true))
    expect(existsSync(join(repoPath, 'beta.txt'))).toBe(false)
    expect(readFileSync(join(repoPath, 'moveTarget', 'beta.txt'), 'utf-8')).toBe('beta')

    expect(dispatchRebound('treeSrc', 'c', 'KeyC').defaultPrevented).toBe(true)
    expect(dispatchRebound('copyTarget', 'v', 'KeyV').defaultPrevented).toBe(true)
    await waitFor(() =>
      expect(existsSync(join(repoPath, 'copyTarget', 'treeSrc', 'nested', 'leaf.txt'))).toBe(true)
    )
    expect(
      readFileSync(join(repoPath, 'copyTarget', 'treeSrc', 'nested', 'leaf.txt'), 'utf-8')
    ).toBe('leaf')
  })

  it('copies and cuts files and folders from the row context menu', async () => {
    renderHarness(repoPath, rows)

    let item = await openMenuItem('gamma.txt', 'Copy')
    fireEvent.click(item)
    item = await openMenuItem('menuCopyTarget', 'Paste')
    fireEvent.click(item)
    await waitFor(() =>
      expect(existsSync(join(repoPath, 'menuCopyTarget', 'gamma.txt'))).toBe(true)
    )
    expect(readFileSync(join(repoPath, 'menuCopyTarget', 'gamma.txt'), 'utf-8')).toBe('gamma')
    expect(existsSync(join(repoPath, 'gamma.txt'))).toBe(true)

    item = await openMenuItem('delta.txt', 'Cut')
    fireEvent.click(item)
    item = await openMenuItem('menuMoveTarget', 'Paste')
    fireEvent.click(item)
    await waitFor(() =>
      expect(existsSync(join(repoPath, 'menuMoveTarget', 'delta.txt'))).toBe(true)
    )
    expect(existsSync(join(repoPath, 'delta.txt'))).toBe(false)
    expect(readFileSync(join(repoPath, 'menuMoveTarget', 'delta.txt'), 'utf-8')).toBe('delta')

    item = await openMenuItem('menuTreeSrc', 'Cut')
    fireEvent.click(item)
    item = await openMenuItem('menuMoveTarget', 'Paste')
    fireEvent.click(item)
    await waitFor(() =>
      expect(existsSync(join(repoPath, 'menuMoveTarget', 'menuTreeSrc', 'leaf.txt'))).toBe(true)
    )
    expect(existsSync(join(repoPath, 'menuTreeSrc'))).toBe(false)
    expect(readFileSync(join(repoPath, 'menuMoveTarget', 'menuTreeSrc', 'leaf.txt'), 'utf-8')).toBe(
      'menu leaf'
    )
  })
})
