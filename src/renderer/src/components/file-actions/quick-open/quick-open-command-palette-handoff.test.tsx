// @vitest-environment happy-dom

import React, { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const openQuickOpenFileMock = vi.hoisted(() => vi.fn(async () => undefined))
const statQuickOpenDirectPathMock = vi.hoisted(() =>
  vi.fn(async (_context: unknown, _path: string): Promise<{ status: 'file' | 'not-file' }> => ({
    status: 'file'
  }))
)
const useRuntimeFileListMock = vi.hoisted(() =>
  vi.fn(() => ({
    files: ['src/alpha.ts', 'src/beta.ts'],
    loading: false,
    refreshing: false,
    loadError: null,
    truncated: false,
    recentError: null
  }))
)
const useActiveWorktreeMock = vi.hoisted(() =>
  vi.fn(() => ({
    id: 'wt-1',
    path: '/repo'
  }))
)
const useFileListOperationOwnerMock = vi.hoisted(() =>
  vi.fn(() => ({
    kind: 'local' as const
  }))
)
const useQuickOpenHistoryMock = vi.hoisted(() => vi.fn(() => []))
let runWindowShortcutAction: ReturnType<typeof vi.fn>

vi.mock('./quick-open-file-navigation', () => ({
  openQuickOpenFile: openQuickOpenFileMock
}))

vi.mock('@/runtime/files/metadata/runtime-file-metadata-client', () => ({
  statQuickOpenDirectPath: statQuickOpenDirectPathMock
}))

vi.mock('@/components/file-actions/quick-open/quick-open-file-list', () => ({
  useRuntimeFileListForWorktree: useRuntimeFileListMock
}))

vi.mock('@/store/workspaces/selection/use-selected-worktree', () => ({
  useActiveWorktree: useActiveWorktreeMock
}))

vi.mock(
  '@/components/right-sidebar/file-explorer/navigation/file-explorer-operation-owner',
  () => ({
    useFileListOperationOwner: useFileListOperationOwnerMock,
    getFileExplorerOperationRoute: () => ({ target: { kind: 'local' as const } })
  })
)

vi.mock('@/lib/files/search/quick-open-file-history', () => ({
  useQuickOpenHistory: useQuickOpenHistoryMock
}))

vi.mock('@/lib/files/access/local-file-access', () => ({
  userNamedFileAccess: () => ({ kind: 'user-named-path' as const })
}))

vi.mock('@/lib/pane-manager/pane-focus/useModalReturnFocus', () => ({
  useModalReturnFocus: () => ({
    captureReturnFocus: () => undefined,
    captureReturnFocusFrom: () => undefined,
    capturedReturnElement: () => null,
    skipReturnFocus: () => undefined
  })
}))

vi.mock('@/components/icons/FileTypeIcon', () => ({
  FileTypeIcon: () => null
}))

vi.mock('@/components/file-actions/file-path-cursor-tooltip', () => ({
  FilePathCursorTooltip: ({ children }: { children: React.ReactNode }) => children,
  splitTrailingSegment: (path: string) => {
    const slash = path.lastIndexOf('/')
    return slash === -1
      ? { directory: '', filename: path }
      : { directory: path.slice(0, slash), filename: path.slice(slash + 1) }
  }
}))

import QuickOpen from './QuickOpen'
import CommandPalette from '@/components/command-palette/CommandPalette'
import { useAppStore } from '@/store'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const roots: Root[] = []
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')

function mountHandoff(): Root {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  return root
}

async function typeInto(value: string): Promise<HTMLInputElement> {
  const input = document.querySelector('input[placeholder="Go to file (or #symbol)..."]')
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('missing Quick Open input')
  }
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  await act(async () => {
    valueSetter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  return input
}

function commandRowLabels(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-slot="command-item"]')).map(
    (row) => row.textContent ?? ''
  )
}

describe('Quick Open `>` handoff to the command palette', () => {
  beforeEach(() => {
    openQuickOpenFileMock.mockReset().mockResolvedValue(undefined)
    statQuickOpenDirectPathMock.mockReset().mockResolvedValue({ status: 'file' })
    useRuntimeFileListMock.mockReset().mockReturnValue({
      files: ['src/alpha.ts', 'src/beta.ts'],
      loading: false,
      refreshing: false,
      loadError: null,
      truncated: false,
      recentError: null
    })
    runWindowShortcutAction = vi.fn()
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { ui: { runWindowShortcutAction } }
    })
    localStorage.clear()
    useAppStore.setState({
      activeModal: 'quick-open',
      modalData: {},
      activeWorktreeId: 'wt-1',
      keybindings: {}
    })
  })

  afterEach(async () => {
    for (const root of roots) {
      await act(async () => {
        root.unmount()
      })
    }
    roots.length = 0
    useAppStore.setState(useAppStore.getInitialState(), true)
    document.body.replaceChildren()
    localStorage.clear()
    if (originalApiDescriptor) {
      Object.defineProperty(window, 'api', originalApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
    vi.restoreAllMocks()
  })

  it('preserves `>` and the trailing query in the real palette input, filters to matching commands, and runs the chosen command', async () => {
    const root = mountHandoff()
    await act(async () => {
      root.render(
        createElement(React.Fragment, null, createElement(QuickOpen), createElement(CommandPalette))
      )
    })

    await typeInto('>settings')
    expect(useAppStore.getState().activeModal).toBe('command-palette')
    expect(useAppStore.getState().modalData.query).toBe('>settings')

    const paletteInput: HTMLInputElement = await vi.waitFor(() => {
      const input = document.querySelector<HTMLInputElement>(
        'input[placeholder="Type the name of a command to run."]'
      )
      if (!input) {
        throw new Error('missing command palette input')
      }
      return input
    })
    expect(paletteInput.value).toBe('>settings')

    await vi.waitFor(() => {
      const labels = commandRowLabels()
      expect(labels.some((label) => label.includes('Open settings'))).toBe(true)
    })
    const labels = commandRowLabels()
    expect(labels.some((label) => label.includes('Open settings'))).toBe(true)
    expect(labels.some((label) => label.includes('Toggle sidebar'))).toBe(false)

    await act(async () => {
      const row = Array.from(
        document.querySelectorAll<HTMLElement>('[data-slot="command-item"]')
      ).find((item) => (item.textContent ?? '').includes('Open settings'))
      if (!row) {
        throw new Error('missing matching command row')
      }
      row.click()
    })
    await vi.waitFor(() => {
      expect(runWindowShortcutAction).toHaveBeenCalledWith('app.settings')
    })
    expect(useAppStore.getState().activeModal).toBe('none')
  })

  it('shows all commands for a bare `>` in the real palette input', async () => {
    const root = mountHandoff()
    await act(async () => {
      root.render(
        createElement(React.Fragment, null, createElement(QuickOpen), createElement(CommandPalette))
      )
    })

    await typeInto('>')
    expect(useAppStore.getState().activeModal).toBe('command-palette')
    expect(useAppStore.getState().modalData.query).toBe('>')

    const paletteInput: HTMLInputElement = await vi.waitFor(() => {
      const input = document.querySelector<HTMLInputElement>(
        'input[placeholder="Type the name of a command to run."]'
      )
      if (!input) {
        throw new Error('missing command palette input')
      }
      return input
    })
    expect(paletteInput.value).toBe('>')
    await vi.waitFor(() => {
      const labels = commandRowLabels()
      expect(labels.some((label) => label.includes('Open settings'))).toBe(true)
      expect(labels.some((label) => label.includes('Toggle sidebar'))).toBe(true)
    })
  })
})
