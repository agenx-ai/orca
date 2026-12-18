// @vitest-environment happy-dom
import React, { act, useMemo, useRef } from 'react'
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
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { useFileExplorerKeys } from '../selection/useFileExplorerKeys'
import { createFileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import { useFileExplorerInlineInput } from './useFileExplorerInlineInput'
import { InlineInputRow } from './file-explorer-inline-input-row'

const WORKTREE_ID = 'folder:folder-1'
const initialStoreState = useAppStore.getInitialState()
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
const tempRoots: string[] = []

describe('inline rename input confirmation', () => {
  let repoPath: string
  let fileNode: TreeNode

  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const tempRoot = mkdtempSync(join(resolve(process.env.TMPDIR ?? '.tmp'), 'inline-rename-'))
    tempRoots.push(tempRoot)
    repoPath = join(tempRoot, 'repo')
    mkdirSync(repoPath, { recursive: true })
    const oldPath = join(repoPath, 'old.ts')
    writeFileSync(oldPath, 'draft text')
    fileNode = {
      name: 'old.ts',
      path: oldPath,
      relativePath: 'old.ts',
      isDirectory: false,
      depth: 0,
      operationOwner: { kind: 'local' }
    }
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        fs: {
          rename: async ({ oldPath, newPath }: { oldPath: string; newPath: string }) => {
            renameSync(oldPath, newPath)
            return { ok: true }
          }
        }
      }
    })
    useAppStore.setState({
      settings: getDefaultSettings('/fixture-home'),
      folderWorkspaces: [makeFolderWorkspace({ folderPath: repoPath, executionHostId: 'local' })],
      activeWorktreeId: WORKTREE_ID,
      activeWorkspaceExecutionHostId: 'local',
      rightSidebarOpen: true,
      rightSidebarTab: 'explorer',
      rightSidebarExplorerView: 'files',
      keybindings: {},
      openFiles: []
    })
  })

  afterEach(() => {
    cleanup()
    document.body.innerHTML = ''
    useAppStore.setState(initialStoreState, true)
    if (originalApiDescriptor) {
      Object.defineProperty(window, 'api', originalApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
    for (const tempRoot of tempRoots.splice(0)) {
      rmSync(tempRoot, { recursive: true, force: true })
    }
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('does not take native Enter while editing and commits the rename on Enter without opening or toggling', async () => {
    const activateNode = vi.fn()
    const toggleDir = vi.fn()
    const refreshDir = vi.fn(async () => {})

    function Harness(): React.JSX.Element {
      const shellRef = useRef<HTMLDivElement>(null)
      const treeRef = useRef<HTMLDivElement>(null)
      const scrollRef = useRef<HTMLDivElement>(null)
      const rowProjection = useMemo(() => createFileExplorerRowProjection([fileNode]), [])
      const inline = useFileExplorerInlineInput({
        activeWorktreeId: WORKTREE_ID,
        worktreePath: repoPath,
        displayRootPath: repoPath,
        expanded: new Set(),
        rowProjection,
        scrollRef,
        refreshDir
      })
      useFileExplorerKeys({
        containerRef: shellRef,
        treeRef,
        rowProjection,
        expandedPaths: new Set(),
        canToggleDirectories: true,
        inlineInput: inline.inlineInput,
        selectedPaths: new Set([fileNode.path]),
        selectedNode: fileNode,
        activateNode,
        moveSelection: () => {},
        toggleDir,
        startRename: inline.startRename,
        requestDelete: () => {},
        requestDeleteAll: () => {},
        scrollToIndex: () => {},
        activeWorktreeId: WORKTREE_ID,
        pathOwner: 'unresolved'
      })
      return (
        <div ref={shellRef} data-orca-explorer-shell="">
          <button type="button" data-testid="native-control">
            Native
          </button>
          <div ref={treeRef} tabIndex={-1}>
            <div data-index="0">
              <button
                type="button"
                data-file-explorer-row=""
                data-testid="file-row"
                onClick={() => {}}
              >
                {fileNode.name}
              </button>
            </div>
            {inline.inlineInput ? (
              <InlineInputRow
                depth={inline.inlineInput.depth}
                inlineInput={inline.inlineInput}
                onSubmit={inline.handleInlineSubmit}
                onCancel={inline.dismissInlineInput}
              />
            ) : null}
          </div>
        </div>
      )
    }

    const { getByTestId, getByLabelText } = render(<Harness />)
    const rowButton = getByTestId('file-row')
    act(() => {
      rowButton.focus()
    })
    const startEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      bubbles: true,
      cancelable: true
    })
    act(() => {
      rowButton.dispatchEvent(startEvent)
    })
    expect(startEvent.defaultPrevented).toBe(true)

    const input = await vi.waitFor(() => {
      const element = getByLabelText('Rename')
      if (!(element instanceof HTMLInputElement)) {
        throw new Error('Rename control is not an input')
      }
      return element
    })
    expect(input.value).toBe('old.ts')
    await vi.waitFor(() => expect(document.activeElement).toBe(input))

    const nativeControl = getByTestId('native-control')
    act(() => {
      nativeControl.focus()
    })
    const nativeEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      bubbles: true,
      cancelable: true
    })
    act(() => {
      nativeControl.dispatchEvent(nativeEnter)
    })
    expect(nativeEnter.defaultPrevented).toBe(false)
    expect(activateNode).not.toHaveBeenCalled()
    expect(toggleDir).not.toHaveBeenCalled()

    act(() => {
      input.focus()
    })
    input.value = 'new.ts'
    const confirmEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      bubbles: true,
      cancelable: true
    })
    act(() => {
      input.dispatchEvent(confirmEvent)
    })
    expect(confirmEvent.defaultPrevented).toBe(true)
    await vi.waitFor(() => expect(existsSync(join(repoPath, 'new.ts'))).toBe(true))
    expect(existsSync(join(repoPath, 'old.ts'))).toBe(false)
    expect(readFileSync(join(repoPath, 'new.ts'), 'utf-8')).toBe('draft text')
    expect(activateNode).not.toHaveBeenCalled()
    expect(toggleDir).not.toHaveBeenCalled()
    expect(refreshDir).toHaveBeenCalledWith(repoPath)
    expect(useAppStore.getState().openFiles).toHaveLength(0)
  })
})
