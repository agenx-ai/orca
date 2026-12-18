// @vitest-environment happy-dom
import React, { act, useState } from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'
import type { SearchResult } from '../../../../../../shared/file-search/code-search-types'
import { useAppStore } from '@/store/index'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { installAppKeyboardRouter } from '@/lib/keyboard/app-keyboard-router'
import { createFileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import { CombinedSearchResults } from './CombinedSearchResults'
import { CombinedSearchStrip } from './CombinedSearchStrip'
import { useCombinedSearch } from './useCombinedSearch'
import type { NameMatchRowActions } from './use-name-match-row-actions'
import { useFileSearchStepShortcuts } from '../content-search/use-file-search-step-shortcuts'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeRpcClientWithLayoutApply(await importOriginal<typeof RuntimeRpcCallModule>())
)

vi.mock('@/components/sidebar/worktree-list/viewport/use-virtualizer', () => ({
  useSidebarRowsVirtualizer: ({
    count,
    getItemKey,
    estimateSize
  }: {
    count: number
    getItemKey: (index: number) => string
    estimateSize: (index: number) => number
  }) => {
    const virtualRows = Array.from({ length: count }, (_, index) => ({
      index,
      key: getItemKey(index),
      start: index * 24,
      size: estimateSize(index)
    }))
    return {
      virtualizer: {
        measureElement: () => {},
        scrollToIndex: () => {}
      },
      totalSize: count * 24,
      virtualRows
    }
  }
}))

const ROOT = '/repo'
const WT = 'folder:folder-1'
const FILE_A = `${ROOT}/src/a.ts`
const FILE_B = `${ROOT}/src/b.ts`
const RESULTS: SearchResult = {
  files: [
    {
      filePath: FILE_A,
      relativePath: 'src/a.ts',
      matches: [
        { line: 2, column: 5, matchLength: 6, lineContent: 'code needle here' },
        { line: 4, column: 1, matchLength: 6, lineContent: 'needle again' }
      ]
    },
    {
      filePath: FILE_B,
      relativePath: 'src/b.ts',
      matches: [{ line: 8, column: 3, matchLength: 6, lineContent: '  needle tail' }]
    }
  ],
  totalMatches: 3,
  truncated: false
}

const noop = (): void => {}
const ROW_ACTIONS: NameMatchRowActions = {
  open: noop,
  copyPaths: noop,
  startNew: noop,
  startRename: noop,
  duplicate: noop,
  requestDelete: noop,
  dragStart: noop,
  canOpenInOrcaBrowser: () => false,
  deleteShortcutLabel: '',
  connectionId: null,
  runtimeDownloadContext: null
}
const INITIAL = { text: 'needle', allowShort: false, textLatch: true, seeded: false }

function Host(): React.JSX.Element {
  const [query, setQuery] = useState('needle')
  const search = useCombinedSearch({
    activeWorktreeId: WT,
    worktreePath: ROOT,
    query,
    setQuery,
    nameMatches: { total: 0, matches: [] },
    namesLoading: false,
    namesError: null,
    onOpenName: noop,
    onShowAllNames: noop,
    initial: INITIAL
  })
  useFileSearchStepShortcuts()
  return (
    <div>
      <CombinedSearchStrip
        inputRef={search.inputRef}
        worktreeId={WT}
        field={search.field}
        filters={search.filters}
      />
      <CombinedSearchResults
        query={query}
        scopeLabel={undefined}
        model={search.results.model}
        activeIndex={search.results.activeIndex}
        listboxId={search.results.listboxId}
        onActivateRow={search.results.onActivateRow}
        announcement={search.results.announcement}
        announcementRevision={search.results.announcementRevision}
        announcementWorktreeId={search.results.announcementWorktreeId}
        rowActions={ROW_ACTIONS}
        toNode={() => null}
        workspaceId={WT}
        onMenuClosed={noop}
      />
    </div>
  )
}

const initialStoreState = useAppStore.getInitialState()

function selectedOption(): HTMLElement {
  const option = document.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
  if (!option) {
    throw new Error('missing active combined search option')
  }
  return option
}

function optionLabels(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).map(
    (option) => option.getAttribute('aria-label') ?? option.textContent ?? ''
  )
}

describe('combined search F4 and Shift+F4 navigation', () => {
  let frames: FrameRequestCallback[] = []

  function flushFrames(): void {
    for (let round = 0; round < 4 && frames.length > 0; round++) {
      const pending = frames
      frames = []
      for (const callback of pending) {
        callback(0)
      }
    }
  }

  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    installAppKeyboardRouter(window)
    frames = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    useAppStore.setState({
      folderWorkspaces: [makeFolderWorkspace({ folderPath: ROOT, executionHostId: 'local' })],
      activeWorktreeId: WT,
      activeWorkspaceExecutionHostId: 'local',
      rightSidebarOpen: false,
      keybindings: {},
      openFiles: [],
      pendingEditorReveal: null
    })
    useAppStore.getState().updateFileSearchState(WT, {
      active: true,
      loading: false,
      query: 'needle',
      results: RESULTS,
      resultOwner: createFileSearchResultOwner(WT, null, {
        rootPath: ROOT,
        executionHostId: 'local'
      }),
      collapsedFiles: new Set([FILE_A, FILE_B]),
      activeRow: null
    })
  })

  afterEach(() => {
    cleanup()
    document.body.innerHTML = ''
    useAppStore.setState(initialStoreState, true)
    vi.unstubAllGlobals()
  })

  it('expands collapsed matches, highlights the active match, and reveals the editor cursor with F4 and Shift+F4', async () => {
    render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <Host />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    const input = screen.getByPlaceholderText('Search')
    act(() => {
      input.focus()
    })
    await waitFor(() =>
      expect(optionLabels().some((label) => /a\.ts.*collapsed/i.test(label))).toBe(true)
    )

    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'F4',
          code: 'F4',
          bubbles: true,
          cancelable: true
        })
      )
    })
    await act(async () => {
      flushFrames()
    })
    await waitFor(() => expect(selectedOption().getAttribute('aria-label')).toMatch(/^Line 2:/))
    let state = useAppStore.getState()
    expect(state.fileSearchStateByWorktree[WT]?.collapsedFiles.has(FILE_A)).toBe(false)
    expect(state.fileSearchStateByWorktree[WT]?.activeRow).toEqual({
      filePath: FILE_A,
      matchIndex: 0
    })
    expect(state.openFiles.map((file) => file.filePath)).toContain(FILE_A)
    expect(state.pendingEditorReveal).toEqual(
      expect.objectContaining({
        filePath: FILE_A,
        line: 2,
        column: 5,
        matchLength: 6
      })
    )
    const activeA = selectedOption()
    expect(activeA.getAttribute('aria-selected')).toBe('true')
    expect(activeA.className).toContain('bg-foreground/10')
    expect(
      Array.from(activeA.querySelectorAll('span')).some((span) =>
        span.classList.contains('bg-annotation-highlight/30')
      )
    ).toBe(true)
    expect(optionLabels().some((label) => /a\.ts.*expanded/i.test(label))).toBe(true)

    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'F4',
          code: 'F4',
          shiftKey: true,
          bubbles: true,
          cancelable: true
        })
      )
    })
    await act(async () => {
      flushFrames()
    })
    await waitFor(() => expect(selectedOption().getAttribute('aria-label')).toMatch(/^Line 8:/))
    state = useAppStore.getState()
    expect(state.fileSearchStateByWorktree[WT]?.collapsedFiles.has(FILE_B)).toBe(false)
    expect(state.fileSearchStateByWorktree[WT]?.activeRow).toEqual({
      filePath: FILE_B,
      matchIndex: 0
    })
    expect(state.openFiles.map((file) => file.filePath)).toContain(FILE_B)
    expect(state.pendingEditorReveal).toEqual(
      expect.objectContaining({
        filePath: FILE_B,
        line: 8,
        column: 3,
        matchLength: 6
      })
    )
    const activeB = selectedOption()
    expect(activeB.className).toContain('bg-foreground/10')
    expect(
      Array.from(activeB.querySelectorAll('span')).some((span) =>
        span.classList.contains('bg-annotation-highlight/30')
      )
    ).toBe(true)
  })
})
