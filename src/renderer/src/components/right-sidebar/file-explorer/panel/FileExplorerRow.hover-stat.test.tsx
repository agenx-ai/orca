// @vitest-environment happy-dom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import type { FsChangedPayload } from '../../../../../../shared/file-watch/filesystem-change-event'
import type { TreeNode } from '../tree/file-explorer-types'
import { FileExplorerRow, type FileExplorerRowProps } from './FileExplorerRow'
import { useFileExplorerHoverStat } from './use-file-explorer-hover-stat'

const initialStoreState = useAppStore.getInitialState()
const WORKTREE_ID = 'folder:folder-1'
const REPO_PATH = '/repo'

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

describe('FileExplorerRow hover stat', () => {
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
    useAppStore.setState(initialStoreState, true)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('stats files on row hover and renders metadata while directories only show their path', async () => {
    const fixedNow = Date.UTC(2026, 11, 17, 12, 0, 0)
    vi.spyOn(Date, 'now').mockReturnValue(fixedNow)
    const mtime = fixedNow - 2 * 60_000
    const stat = vi.fn(async () => ({ size: 1536, mtime, isDirectory: false }))
    stubLocalFileSystem(stat)
    seedLocalFolder()
    const fileNode = makeNode({
      name: 'index.ts',
      path: '/repo/src/index.ts',
      relativePath: 'src/index.ts',
      operationOwner: { kind: 'local' }
    })
    const directoryNode = makeNode({
      name: 'src',
      path: '/repo/src',
      relativePath: 'src',
      isDirectory: true,
      operationOwner: { kind: 'local' }
    })
    const { container, root } = await renderHoverRows([fileNode, directoryNode])
    roots.push(root)

    const fileButton = findRowButton(container, 'index.ts')
    const directoryButton = findRowButton(container, 'src')
    await act(async () => {
      hoverRow(fileButton)
    })
    await vi.waitFor(() => {
      const tooltip = document.body.querySelector('[data-cursor-tooltip]')?.textContent ?? ''
      expect(tooltip).toContain('src/index.ts')
    })
    const fileTooltip = document.body.querySelector('[data-cursor-tooltip]')?.textContent ?? ''
    const localTime = new Intl.DateTimeFormat('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(mtime)
    expect(fileTooltip).toContain('Size: 1.50 KB')
    expect(fileTooltip).toContain(`Modified: 2 minutes ago (${localTime})`)
    expect(stat).toHaveBeenCalledTimes(1)
    expect(stat).toHaveBeenCalledWith(expect.objectContaining({ filePath: '/repo/src/index.ts' }))

    await act(async () => {
      leaveRow(fileButton)
    })
    await vi.waitFor(() => {
      expect(document.body.querySelector('[data-cursor-tooltip]')).toBeNull()
    })

    await act(async () => {
      hoverRow(directoryButton)
    })
    await vi.waitFor(() => {
      const tooltip = document.body.querySelector('[data-cursor-tooltip]')
      expect(tooltip?.textContent).toBe('src')
    })
    const directoryTooltip = document.body.querySelector('[data-cursor-tooltip]')?.textContent ?? ''
    expect(directoryTooltip).not.toContain('Size:')
    expect(directoryTooltip).not.toContain('Modified:')
    expect(stat).toHaveBeenCalledTimes(1)
  })

  it('refreshes an open tooltip on file watch changes without letting an older stat overwrite it', async () => {
    const fixedNow = Date.UTC(2026, 11, 17, 12, 0, 0)
    vi.spyOn(Date, 'now').mockReturnValue(fixedNow)
    const initialMtime = fixedNow - 5 * 60_000
    const pending: {
      promise: Promise<{ size: number; mtime: number; isDirectory: boolean }>
      resolve: (value: { size: number; mtime: number; isDirectory: boolean }) => void
    }[] = []
    let calls = 0
    const stat = vi.fn(() => {
      calls += 1
      if (calls === 1) {
        return Promise.resolve({ size: 1024, mtime: initialMtime, isDirectory: false })
      }
      const deferred = Promise.withResolvers<{
        size: number
        mtime: number
        isDirectory: boolean
      }>()
      pending.push(deferred)
      return deferred.promise
    })
    const fs = stubLocalFileSystem(stat)
    seedLocalFolder()
    const fileNode = makeNode({
      name: 'index.ts',
      path: '/repo/src/index.ts',
      relativePath: 'src/index.ts',
      operationOwner: { kind: 'local' }
    })
    const { container, root } = await renderHoverRows([fileNode])
    roots.push(root)

    const fileButton = findRowButton(container, 'index.ts')
    await act(async () => {
      hoverRow(fileButton)
    })
    await vi.waitFor(() => {
      const tooltip = document.body.querySelector('[data-cursor-tooltip]')
      expect(tooltip?.textContent).toContain('Size: 1.00 KB')
    })
    expect(document.body.querySelector('[data-cursor-tooltip]')?.textContent).toContain(
      'Modified: 5 minutes ago'
    )

    const changeEvent: FsChangedPayload = {
      worktreePath: '/repo',
      events: [{ kind: 'update', absolutePath: '/repo/src/index.ts' }]
    }
    await act(async () => {
      fs.emit(changeEvent)
    })
    await vi.waitFor(() => expect(stat).toHaveBeenCalledTimes(2))
    await act(async () => {
      fs.emit(changeEvent)
    })
    await vi.waitFor(() => expect(stat).toHaveBeenCalledTimes(3))

    const newer = pending[1]
    const older = pending[0]
    if (!newer || !older) {
      throw new Error('expected pending stat calls')
    }
    await act(async () => {
      newer.resolve({ size: 3072, mtime: fixedNow - 60_000, isDirectory: false })
    })
    await vi.waitFor(() => {
      const tooltip = document.body.querySelector('[data-cursor-tooltip]')
      expect(tooltip?.textContent).toContain('Size: 3.00 KB')
      expect(tooltip?.textContent).toContain('Modified: 1 minute ago')
    })

    await act(async () => {
      older.resolve({ size: 2048, mtime: fixedNow - 3 * 60_000, isDirectory: false })
      await Promise.resolve()
    })
    await vi.waitFor(() => {
      const tooltip = document.body.querySelector('[data-cursor-tooltip]')?.textContent ?? ''
      expect(tooltip).toContain('Size: 3.00 KB')
      expect(tooltip).toContain('Modified: 1 minute ago')
      expect(tooltip).not.toContain('Size: 2.00 KB')
    })
  })
})

function hoverRow(button: HTMLButtonElement): void {
  button.dispatchEvent(
    new PointerEvent('pointermove', {
      bubbles: true,
      pointerType: 'mouse',
      clientX: 40,
      clientY: 24
    })
  )
}

function leaveRow(button: HTMLButtonElement): void {
  button.dispatchEvent(
    new PointerEvent('pointerout', {
      bubbles: true,
      pointerType: 'mouse',
      relatedTarget: document.body
    })
  )
}

function findRowButton(container: HTMLElement, name: string): HTMLButtonElement {
  const button = Array.from(
    container.querySelectorAll<HTMLButtonElement>('button[data-file-explorer-row]')
  ).find((candidate) => candidate.textContent?.includes(name))
  if (!button) {
    throw new Error(`missing row button for ${name}`)
  }
  return button
}

function stubLocalFileSystem(stat: ReturnType<typeof vi.fn>) {
  const listeners = new Set<(payload: FsChangedPayload) => void>()
  const onFsChanged = vi.fn((listener: (payload: FsChangedPayload) => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  })
  vi.stubGlobal('api', { fs: { stat, onFsChanged } })
  return {
    onFsChanged,
    emit: (payload: FsChangedPayload) => {
      for (const listener of listeners) {
        listener(payload)
      }
    }
  }
}

function seedLocalFolder(): void {
  useAppStore.setState({
    settings: getDefaultSettings('/fixture-home'),
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: 'local',
    folderWorkspaces: [makeFolderWorkspace({ folderPath: REPO_PATH, executionHostId: 'local' })]
  })
}

async function renderHoverRows(
  nodes: TreeNode[]
): Promise<{ container: HTMLDivElement; root: Root }> {
  function HoverRows(): React.JSX.Element {
    const hoverStat = useFileExplorerHoverStat({
      activeWorktreeId: WORKTREE_ID,
      worktreePath: REPO_PATH
    })
    return (
      <TooltipProvider delayDuration={0}>
        <div>
          {nodes.map((node) => (
            <FileExplorerRow key={node.path} {...makeRowProps(node, { hoverStat })} />
          ))}
        </div>
      </TooltipProvider>
    )
  }

  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(<HoverRows />)
  })
  return { container, root }
}
