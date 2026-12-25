// @vitest-environment happy-dom
import React from 'react'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'
import type * as RuntimeCapabilityProofModule from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY } from '../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import type { TreeNode } from '../tree/file-explorer-types'
import { FileExplorerRow, type FileExplorerRowProps } from './FileExplorerRow'
import { useFileExplorerHoverStat } from './use-file-explorer-hover-stat'

const callRuntimeRpcMock = vi.hoisted(() => vi.fn())
const supportsCapabilitiesMock = vi.hoisted(() => vi.fn())

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeRpcCallModule>()
  return {
    ...actual,
    callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
  }
})

vi.mock('@/runtime/rpc/compatibility/runtime-capability-proof', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeCapabilityProofModule>()
  return {
    ...actual,
    runtimeEnvironmentSupportsCapabilities: (...args: unknown[]) =>
      supportsCapabilitiesMock(...args)
  }
})

const WORKTREE_ID = 'folder:f1'
const REPO_PATH = '/repo'
const OUTSIDE_PATH = '/opt/shared/file.txt'
const initialStoreState = useAppStore.getInitialState()

function outsideFileNode(): TreeNode {
  return {
    name: 'file.txt',
    path: OUTSIDE_PATH,
    relativePath: 'file.txt',
    isDirectory: false,
    isSymlink: false,
    depth: 0,
    outsideProject: true,
    operationOwner: {
      kind: 'runtime',
      environmentId: 'env-1',
      executionHostId: 'runtime:env-1'
    }
  }
}

function makeRowProps(
  node: TreeNode,
  hoverStat: ReturnType<typeof useFileExplorerHoverStat>
): FileExplorerRowProps {
  const noop = (): void => {}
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
    hoverStat,
    canOpenInOrcaBrowser: false,
    canCollapseFolderSubtree: false,
    targetDir: REPO_PATH,
    targetDepth: 0,
    selectionSize: 1,
    onClick: noop,
    onDoubleClick: noop,
    onViewFile: noop,
    onContextMenuSelect: noop,
    onCopyPaths: noop,
    onCut: noop,
    onCopy: noop,
    onPaste: noop,
    canPaste: false,
    onStartNew: noop,
    onStartRename: noop,
    onDuplicate: noop,
    onAddFolderAsProject: noop,
    canAddAsProject: () => false,
    onOpenInTerminal: noop,
    onRequestDelete: noop,
    onCollapseFolderSubtree: noop,
    onFindInFolder: noop,
    onMoveDrop: noop,
    onDragTargetChange: noop,
    onDragSourceChange: noop,
    onDragExpandDir: noop,
    onNativeDragTargetChange: noop,
    onNativeDragExpandDir: noop
  }
}

function HoverHarness(): React.JSX.Element {
  const hoverStat = useFileExplorerHoverStat({
    activeWorktreeId: WORKTREE_ID,
    worktreePath: REPO_PATH
  })
  return (
    <TooltipProvider delayDuration={0}>
      <FileExplorerRow {...makeRowProps(outsideFileNode(), hoverStat)} />
    </TooltipProvider>
  )
}

async function hoverOutsideRow(): Promise<void> {
  const rowButton = document.querySelector<HTMLButtonElement>('button[data-file-explorer-row]')
  if (!rowButton) {
    throw new Error('missing outside-project row')
  }
  await act(async () => {
    rowButton.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        pointerType: 'mouse',
        clientX: 40,
        clientY: 24
      })
    )
  })
}

describe('FileExplorerRow outside-project hover stat on a paired host', () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({
      folderWorkspaces: [
        folder('f1', 'g1', {
          folderPath: REPO_PATH,
          executionHostId: 'runtime:env-1'
        })
      ],
      projectGroups: [group('g1', 'group', { executionHostId: 'runtime:env-1' })],
      activeWorktreeId: WORKTREE_ID,
      activeWorkspaceExecutionHostId: 'runtime:env-1',
      runtimeEnvironments: [],
      runtimeEnvironmentCatalogHydrated: true
    })
    callRuntimeRpcMock.mockReset()
    supportsCapabilitiesMock.mockReset()
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
    vi.restoreAllMocks()
  })

  it('routes an outside-project stat to the paired host when it supports outside-workspace stats', async () => {
    const fixedNow = Date.UTC(2026, 11, 17, 12, 0, 0)
    const mtime = fixedNow - 5 * 60_000
    vi.spyOn(Date, 'now').mockReturnValue(fixedNow)
    supportsCapabilitiesMock.mockResolvedValue([true])
    callRuntimeRpcMock.mockResolvedValue({ size: 4301, mtime, isDirectory: false })

    render(<HoverHarness />)
    await hoverOutsideRow()

    await waitFor(() => {
      const tooltip = document.body.querySelector('[data-cursor-tooltip]')?.textContent ?? ''
      expect(tooltip).toContain(OUTSIDE_PATH)
      expect(tooltip).toContain('Size: 4.20 KB')
      expect(tooltip).toContain('Modified: 5 minutes ago')
    })
    expect(supportsCapabilitiesMock).toHaveBeenCalledWith(
      'env-1',
      [FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY],
      undefined,
      [FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY]
    )
    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: 'env-1' },
      'files.stat',
      {
        worktree: 'id:folder:f1',
        relativePath: OUTSIDE_PATH,
        allowOutsideWorkspace: true
      },
      { timeoutMs: 15_000 }
    )
  })

  it('shows only the absolute path when the old paired host lacks the outside-workspace capability', async () => {
    supportsCapabilitiesMock.mockResolvedValue([false])

    render(<HoverHarness />)
    await hoverOutsideRow()

    await waitFor(() => {
      expect(document.body.querySelector('[data-cursor-tooltip]')?.textContent).toBe(OUTSIDE_PATH)
    })
    expect(supportsCapabilitiesMock).toHaveBeenCalledTimes(1)
    expect(callRuntimeRpcMock).not.toHaveBeenCalled()
  })
})
