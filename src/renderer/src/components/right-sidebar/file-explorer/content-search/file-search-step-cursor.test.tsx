// @vitest-environment happy-dom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SearchResult } from '../../../../../../shared/file-search/code-search-types'
import { useAppStore } from '@/store'
import { createFileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import { installAppKeyboardRouter } from '@/lib/keyboard/app-keyboard-router'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { useFileSearchStepShortcuts } from './use-file-search-step-shortcuts'

const WT = 'folder:folder-1'
const ROOT = '/repo'
const initialAppState = useAppStore.getInitialState()
const roots: Root[] = []
let frames: FrameRequestCallback[] = []

function Host(): null {
  useFileSearchStepShortcuts()
  return null
}

function dispatchChord(
  target: EventTarget,
  init: { key: string; code: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean }
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    ...init,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(event)
  return event
}

function flushRevealFrames(): void {
  for (let round = 0; round < 2; round++) {
    const pending = frames
    frames = []
    for (const callback of pending) {
      callback(0)
    }
  }
}

const RESULTS: SearchResult = {
  files: [
    {
      filePath: `${ROOT}/src/a.ts`,
      relativePath: 'src/a.ts',
      matches: [{ line: 2, column: 5, matchLength: 6, lineContent: 'xx needle' }]
    },
    {
      filePath: `${ROOT}/src/b.ts`,
      relativePath: 'src/b.ts',
      matches: [{ line: 8, column: 3, matchLength: 6, lineContent: '  needle' }]
    }
  ],
  totalMatches: 2,
  truncated: false
}

describe('file search step shortcuts cursor reveal', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    useAppStore.setState(initialAppState, true)
    installAppKeyboardRouter(window)
    frames = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    useAppStore.setState({
      activeWorktreeId: WT,
      activeWorkspaceExecutionHostId: 'local',
      folderWorkspaces: [makeFolderWorkspace({ folderPath: ROOT, executionHostId: 'local' })],
      keybindings: {},
      openFiles: [],
      pendingEditorReveal: null
    })
    useAppStore.getState().updateFileSearchState(WT, {
      active: true,
      loading: false,
      query: 'needle',
      results: RESULTS,
      activeRow: null,
      collapsedFiles: new Set([`${ROOT}/src/a.ts`]),
      resultOwner: createFileSearchResultOwner(WT, null, {
        rootPath: ROOT,
        executionHostId: 'local'
      })
    })
  })

  afterEach(async () => {
    while (roots.length > 0) {
      const root = roots.pop()
      await act(async () => {
        root?.unmount()
      })
    }
    document.body.innerHTML = ''
    useAppStore.setState(initialAppState, true)
    vi.unstubAllGlobals()
  })

  it('opens each stepped match and sets the pending editor reveal to its line and column', async () => {
    const root = createRoot(document.createElement('div'))
    roots.push(root)
    await act(async () => {
      root.render(createElement(Host))
    })

    const next = dispatchChord(document.body, { key: 'F4', code: 'F4' })
    expect(next.defaultPrevented).toBe(true)
    flushRevealFrames()

    let state = useAppStore.getState()
    const search = state.fileSearchStateByWorktree[WT]
    expect(search?.activeRow).toEqual({ filePath: `${ROOT}/src/a.ts`, matchIndex: 0 })
    expect(search?.collapsedFiles).not.toContain(`${ROOT}/src/a.ts`)
    expect(state.openFiles.map((file) => file.filePath)).toContain(`${ROOT}/src/a.ts`)
    expect(state.pendingEditorReveal).toEqual({
      fileId: `${ROOT}/src/a.ts`,
      filePath: `${ROOT}/src/a.ts`,
      line: 2,
      column: 5,
      matchLength: 6,
      lfPosition: true
    })

    const prev = dispatchChord(document.body, { key: 'F4', code: 'F4', shiftKey: true })
    expect(prev.defaultPrevented).toBe(true)
    flushRevealFrames()

    state = useAppStore.getState()
    expect(state.fileSearchStateByWorktree[WT]?.activeRow).toEqual({
      filePath: `${ROOT}/src/b.ts`,
      matchIndex: 0
    })
    expect(state.openFiles.map((file) => file.filePath)).toContain(`${ROOT}/src/b.ts`)
    expect(state.pendingEditorReveal).toEqual({
      fileId: `${ROOT}/src/b.ts`,
      filePath: `${ROOT}/src/b.ts`,
      line: 8,
      column: 3,
      matchLength: 6,
      lfPosition: true
    })
  })

  it('uses rebound step shortcuts and ignores the old F4 chord', async () => {
    useAppStore.setState({
      keybindings: {
        'search.nextResult': ['Mod+Alt+N'],
        'search.previousResult': ['Mod+Alt+P']
      }
    })
    const root = createRoot(document.createElement('div'))
    roots.push(root)
    await act(async () => {
      root.render(createElement(Host))
    })

    const ignored = dispatchChord(document.body, { key: 'F4', code: 'F4' })
    expect(ignored.defaultPrevented).toBe(false)
    expect(useAppStore.getState().fileSearchStateByWorktree[WT]?.activeRow).toBeNull()
    expect(useAppStore.getState().pendingEditorReveal).toBeNull()

    const custom = dispatchChord(document.body, {
      key: 'n',
      code: 'KeyN',
      ctrlKey: true,
      altKey: true
    })
    expect(custom.defaultPrevented).toBe(true)
    flushRevealFrames()
    expect(useAppStore.getState().pendingEditorReveal).toEqual({
      fileId: `${ROOT}/src/a.ts`,
      filePath: `${ROOT}/src/a.ts`,
      line: 2,
      column: 5,
      matchLength: 6,
      lfPosition: true
    })
  })
})
