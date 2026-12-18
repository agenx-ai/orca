// @vitest-environment happy-dom

import React from 'react'
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import type * as LayoutApplySendModule from '@/runtime/workspace-layout/commands/layout-apply-send'
import type * as RuntimeFileMetadataClientModule from '@/runtime/files/metadata/runtime-file-metadata-client'
import type * as UserOpenedLocalPathModule from '@/lib/files/access/user-opened-local-path'
import { useAppStore } from '@/store'
import { useQuickOpenInteraction } from './use-quick-open-interaction'
import QuickOpen from './QuickOpen'

const quickOpenFixture = vi.hoisted(() => ({
  worktreeId: 'folder:f1',
  worktreePath: '/repo1',
  files: ['src/a.ts', 'src/b.ts']
}))

const statUserOpenedPathMock = vi.hoisted(() =>
  vi.fn(async (_context: unknown, filePath: string) => ({
    isDirectory: false,
    escapesWorktree: false,
    resolvedPath: filePath
  }))
)

const statQuickOpenDirectPathMock = vi.hoisted(() =>
  vi.fn(async (_context: unknown, _path: string) => ({ status: 'not-file' as const }))
)

const modalReturnFocusControl = vi.hoisted(() => ({
  captureReturnFocus: vi.fn(),
  capturedReturnElement: vi.fn(() => null),
  skipReturnFocus: vi.fn()
}))

vi.mock('@/lib/files/access/user-opened-local-path', async (importOriginal) => {
  const actual = await importOriginal<typeof UserOpenedLocalPathModule>()
  return { ...actual, statUserOpenedPath: statUserOpenedPathMock }
})

vi.mock('@/runtime/files/metadata/runtime-file-metadata-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeFileMetadataClientModule>()
  return { ...actual, statQuickOpenDirectPath: statQuickOpenDirectPathMock }
})

vi.mock('@/runtime/workspace-layout/commands/layout-apply-send', async (importOriginal) => {
  const actual = await importOriginal<typeof LayoutApplySendModule>()
  return {
    ...actual,
    sendLayoutApply: (
      _state: unknown,
      _worktreeId: string,
      _command: unknown,
      handlers: { asToday: () => void }
    ): boolean => {
      handlers.asToday()
      return true
    }
  }
})

vi.mock('./quick-open-file-list', () => ({
  useRuntimeFileListForWorktree: () => ({
    files: quickOpenFixture.files,
    loading: false,
    refreshing: false,
    loadError: null,
    truncated: false,
    recentError: null
  })
}))

vi.mock('@/store/workspaces/selection/use-selected-worktree', () => ({
  useActiveWorktree: () => ({
    id: quickOpenFixture.worktreeId,
    path: quickOpenFixture.worktreePath
  })
}))

vi.mock(
  '@/components/right-sidebar/file-explorer/navigation/file-explorer-operation-owner',
  () => ({
    useFileListOperationOwner: () => ({ kind: 'local' as const }),
    getFileExplorerOperationRoute: () => ({ target: { kind: 'local' as const } }),
    getFileExplorerOperationOwner: () => ({ kind: 'local' as const }),
    getFileExplorerOperationOwnerFromState: () => ({ kind: 'local' as const }),
    captureFileExplorerOperationGuard: () => ({
      route: { target: { kind: 'local' as const } },
      assertCurrent: () => undefined
    })
  })
)

vi.mock('@/lib/files/search/quick-open-file-history', () => ({
  useQuickOpenHistory: () => []
}))

vi.mock('@/lib/files/access/local-file-access', () => ({
  userNamedFileAccess: () => ({ kind: 'user-named-path' as const })
}))

vi.mock('@/lib/pane-manager/pane-focus/useModalReturnFocus', () => ({
  useModalReturnFocus: () => modalReturnFocusControl
}))

vi.mock('@/components/command-palette/use-command-palette-shortcut', () => ({
  registerQuickOpenCommandPaletteSwitch: () => () => undefined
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

vi.mock('@/components/ui/command', () => ({
  CommandDialog: ({
    open,
    children,
    commandProps
  }: {
    open?: boolean
    children?: React.ReactNode
    commandProps?: { value?: string }
  }) =>
    open
      ? React.createElement(
          'div',
          { 'data-testid': 'qo-dialog', 'data-value': commandProps?.value ?? '' },
          children
        )
      : null,
  CommandInput: ({
    value,
    onValueChange
  }: {
    value?: string
    onValueChange?: (value: string) => void
  }) =>
    React.createElement('input', {
      'data-testid': 'qo-input',
      value: value ?? '',
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => onValueChange?.(event.target.value)
    }),
  CommandList: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'qo-list' }, children),
  CommandEmpty: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'qo-empty' }, children),
  CommandItem: ({
    value,
    disabled,
    onSelect,
    children
  }: {
    value?: string
    disabled?: boolean
    onSelect?: () => void
    children?: React.ReactNode
  }) =>
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'qo-item',
        'data-item-value': value ?? '',
        'data-disabled': disabled ? 'true' : 'false',
        onClick: () => onSelect?.()
      },
      children
    )
}))

type HeldStat = { promise: Promise<void>; resolve: () => void }
const heldStats = new Map<string, HeldStat>()

function holdStat(filePath: string): void {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  heldStats.set(filePath, { promise, resolve })
}

function releaseStat(filePath: string): void {
  const held = heldStats.get(filePath)
  if (!held) {
    throw new Error(`No held stat for ${filePath}`)
  }
  heldStats.delete(filePath)
  held.resolve()
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await Promise.resolve()
  }
}

function seedStore(): void {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    repos: [],
    worktreesByRepo: {},
    detectedWorktreesByRepo: {},
    runtimeEnvironments: [],
    runtimeEnvironmentCatalogHydrated: true,
    removedRuntimeEnvironmentIds: new Set(),
    folderWorkspaces: [
      folder('f1', 'g1', { folderPath: '/repo1', executionHostId: 'local' }),
      folder('f2', 'g2', { folderPath: '/repo2', executionHostId: 'local' })
    ],
    projectGroups: [
      group('g1', 'group-one', { executionHostId: 'local' }),
      group('g2', 'group-two', { executionHostId: 'local' })
    ],
    activeWorktreeId: quickOpenFixture.worktreeId,
    activeWorkspaceExecutionHostId: 'local',
    activeModal: 'quick-open',
    modalData: {},
    settings: null,
    openFiles: [],
    unifiedTabsByWorktree: {},
    groupsByWorktree: {},
    activeFileId: null,
    pendingEditorFocusRequest: null
  })
}

function quickOpenItem(path: string): HTMLButtonElement {
  const element = document.querySelector(`[data-item-value="${path}"]`)
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`Expected Quick Open item for ${path}`)
  }
  return element
}

async function clickItem(path: string): Promise<void> {
  const item = quickOpenItem(path)
  await act(async () => {
    item.click()
    await flushMicrotasks()
  })
}

function setQuery(input: HTMLInputElement, value: string): void {
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  valueSetter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function quickOpenInput(): HTMLInputElement {
  const input = document.querySelector('[data-testid="qo-input"]')
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('Expected Quick Open input element')
  }
  return input
}

async function waitForStatCall(filePath: string): Promise<void> {
  await waitFor(() => {
    expect(statUserOpenedPathMock).toHaveBeenCalledWith(expect.anything(), filePath)
  })
}

describe('useQuickOpenInteraction invalidation', () => {
  beforeEach(() => {
    seedStore()
    quickOpenFixture.worktreeId = 'folder:f1'
    quickOpenFixture.worktreePath = '/repo1'
    quickOpenFixture.files = ['src/a.ts', 'src/b.ts']
    heldStats.clear()
    statUserOpenedPathMock.mockReset().mockImplementation(async (_context, filePath) => ({
      isDirectory: false,
      escapesWorktree: false,
      resolvedPath: filePath
    }))
    statQuickOpenDirectPathMock.mockReset().mockResolvedValue({ status: 'not-file' })
    modalReturnFocusControl.captureReturnFocus.mockReset()
    modalReturnFocusControl.capturedReturnElement.mockReset().mockReturnValue(null)
    modalReturnFocusControl.skipReturnFocus.mockReset()
  })

  afterEach(() => {
    cleanup()
    heldStats.clear()
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('invalidates an in-flight request on workspace switch and modal close without letting stale finish clear the new request', () => {
    useAppStore.setState({
      activeModal: 'quick-open',
      activeWorktreeId: 'folder:f1'
    })
    const { result, rerender } = renderHook(
      ({ worktreeId }: { worktreeId: string }) => useQuickOpenInteraction(worktreeId),
      { initialProps: { worktreeId: 'folder:f1' } }
    )
    let first: ReturnType<typeof result.current.begin> | undefined
    act(() => {
      first = result.current.begin()
    })
    expect(result.current.opening).toBe(true)
    expect(first?.isCurrent()).toBe(true)

    act(() => {
      useAppStore.setState({ activeWorktreeId: 'folder:f2' })
      rerender({ worktreeId: 'folder:f2' })
    })
    expect(result.current.opening).toBe(false)
    expect(first?.isCurrent()).toBe(false)
    expect(() => first?.assertCurrent()).toThrow('Quick Open selection was cancelled.')

    let second: ReturnType<typeof result.current.begin> | undefined
    act(() => {
      second = result.current.begin()
    })
    expect(second?.isCurrent()).toBe(true)
    expect(result.current.opening).toBe(true)
    act(() => {
      first?.finish()
    })
    expect(result.current.opening).toBe(true)

    act(() => {
      useAppStore.setState({ activeModal: 'none' })
    })
    expect(result.current.opening).toBe(false)
    expect(second?.isCurrent()).toBe(false)
    expect(() => second?.assertCurrent()).toThrow('Quick Open selection was cancelled.')
  })

  it('invalidates an in-flight request when the query invalidates the dialog interaction', () => {
    useAppStore.setState({
      activeModal: 'quick-open',
      activeWorktreeId: 'folder:f1'
    })
    const { result } = renderHook(() => useQuickOpenInteraction('folder:f1'))
    let first: ReturnType<typeof result.current.begin> | undefined
    act(() => {
      first = result.current.begin()
    })
    act(() => {
      result.current.invalidate()
    })
    expect(result.current.opening).toBe(false)
    expect(first?.isCurrent()).toBe(false)

    let second: ReturnType<typeof result.current.begin> | undefined
    act(() => {
      second = result.current.begin()
    })
    act(() => {
      first?.finish()
    })
    expect(result.current.opening).toBe(true)
    expect(second?.isCurrent()).toBe(true)
  })
})

describe('Quick Open stale in-flight requests', () => {
  beforeEach(() => {
    seedStore()
    quickOpenFixture.worktreeId = 'folder:f1'
    quickOpenFixture.worktreePath = '/repo1'
    quickOpenFixture.files = ['src/a.ts', 'src/b.ts']
    heldStats.clear()
    statUserOpenedPathMock.mockReset().mockImplementation(async (_context, filePath) => {
      const held = heldStats.get(filePath)
      if (held) {
        await held.promise
      }
      return {
        isDirectory: false,
        escapesWorktree: false,
        resolvedPath: filePath
      }
    })
    statQuickOpenDirectPathMock.mockReset().mockResolvedValue({ status: 'not-file' })
    modalReturnFocusControl.captureReturnFocus.mockReset()
    modalReturnFocusControl.capturedReturnElement.mockReset().mockReturnValue(null)
    modalReturnFocusControl.skipReturnFocus.mockReset()
  })

  afterEach(() => {
    cleanup()
    heldStats.clear()
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('ignores a delayed first stat when the user picks another file, keeping the dialog and focus on the new request', async () => {
    holdStat('/repo1/src/a.ts')
    const view = render(<QuickOpen />)
    await waitFor(() => {
      expect(document.querySelector('[data-item-value="src/a.ts"]')).not.toBeNull()
    })
    const input = quickOpenInput()
    input.focus()
    expect(document.activeElement).toBe(input)

    await clickItem('src/a.ts')
    await waitForStatCall('/repo1/src/a.ts')
    expect(useAppStore.getState().openFiles).toEqual([])

    await act(async () => {
      setQuery(input, 'b')
      await flushMicrotasks()
    })
    await waitFor(() => {
      expect(document.querySelector('[data-item-value="src/b.ts"]')).not.toBeNull()
    })
    expect(document.querySelector('[data-item-value="src/a.ts"]')).toBeNull()
    expect(useAppStore.getState().activeModal).toBe('quick-open')
    expect(document.activeElement).toBe(quickOpenInput())

    holdStat('/repo1/src/b.ts')
    await clickItem('src/b.ts')
    await waitForStatCall('/repo1/src/b.ts')

    // The first stat resolves while the newer request is still in flight.
    await act(async () => {
      releaseStat('/repo1/src/a.ts')
      await flushMicrotasks()
    })
    expect(
      useAppStore.getState().openFiles.some((file) => file.filePath === '/repo1/src/a.ts')
    ).toBe(false)
    expect(useAppStore.getState().activeModal).toBe('quick-open')
    expect(document.querySelector('[data-testid="qo-dialog"]')).not.toBeNull()
    expect(document.querySelector('[role="alert"]')).toBeNull()
    expect(document.activeElement).toBe(quickOpenInput())
    expect(modalReturnFocusControl.skipReturnFocus).not.toHaveBeenCalled()

    await act(async () => {
      releaseStat('/repo1/src/b.ts')
      await flushMicrotasks()
    })
    await waitFor(() => {
      expect(useAppStore.getState().activeModal).toBe('none')
    })
    const state = useAppStore.getState()
    const opened = state.openFiles.find((file) => file.filePath === '/repo1/src/b.ts')
    expect(opened).toBeDefined()
    expect(state.openFiles.some((file) => file.filePath === '/repo1/src/a.ts')).toBe(false)
    expect(state.activeFileId).toBe(opened?.id)
    expect(modalReturnFocusControl.skipReturnFocus).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('ignores a delayed stat from the previous workspace after switching workspaces and opening in the new one', async () => {
    holdStat('/repo1/src/a.ts')
    const view = render(<QuickOpen />)
    await waitFor(() => {
      expect(document.querySelector('[data-item-value="src/a.ts"]')).not.toBeNull()
    })
    await clickItem('src/a.ts')
    await waitForStatCall('/repo1/src/a.ts')
    expect(useAppStore.getState().openFiles).toEqual([])

    // Switch to another workspace while the first stat is still in flight.
    quickOpenFixture.worktreeId = 'folder:f2'
    quickOpenFixture.worktreePath = '/repo2'
    quickOpenFixture.files = ['src/c.ts']
    await act(async () => {
      useAppStore.setState({ activeWorktreeId: 'folder:f2' })
      view.rerender(<QuickOpen />)
      await flushMicrotasks()
    })
    await waitFor(() => {
      expect(document.querySelector('[data-item-value="src/c.ts"]')).not.toBeNull()
    })
    expect(useAppStore.getState().activeModal).toBe('quick-open')
    const input = quickOpenInput()
    input.focus()
    expect(document.activeElement).toBe(input)

    await clickItem('src/c.ts')
    await waitFor(() => {
      expect(useAppStore.getState().activeModal).toBe('none')
      expect(useAppStore.getState().openFiles.length).toBe(1)
    })
    const opened = useAppStore.getState().openFiles[0]
    expect(opened?.filePath).toBe('/repo2/src/c.ts')
    expect(useAppStore.getState().activeFileId).toBe(opened?.id)
    expect(modalReturnFocusControl.skipReturnFocus).toHaveBeenCalledTimes(1)

    // A surface focused after the new open owns focus; the old stat resolving later must not steal it.
    const focusOwnerView = render(
      <button data-testid="new-focus-owner" type="button">
        New focus owner
      </button>
    )
    const focusOwner = focusOwnerView.getByTestId('new-focus-owner')
    focusOwner.focus()
    expect(document.activeElement).toBe(focusOwner)

    await act(async () => {
      releaseStat('/repo1/src/a.ts')
      await flushMicrotasks()
    })
    expect(useAppStore.getState().openFiles).toHaveLength(1)
    expect(
      useAppStore.getState().openFiles.some((file) => file.filePath === '/repo1/src/a.ts')
    ).toBe(false)
    expect(useAppStore.getState().activeFileId).toBe(opened?.id)
    expect(useAppStore.getState().activeModal).toBe('none')
    expect(document.activeElement).toBe(focusOwner)
    expect(modalReturnFocusControl.skipReturnFocus).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[role="alert"]')).toBeNull()
    view.unmount()
  })
})
