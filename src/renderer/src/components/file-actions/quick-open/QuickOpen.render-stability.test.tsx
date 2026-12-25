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
const deferredControl: { holdValue: string | null } = vi.hoisted(() => ({ holdValue: null }))

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof React>('react')
  return {
    ...actual,
    useDeferredValue: (value: unknown): unknown => {
      const deferred = actual.useDeferredValue(value)
      return deferredControl.holdValue !== null && typeof value === 'string'
        ? deferredControl.holdValue
        : deferred
    }
  }
})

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
    capturedReturnElement: () => null,
    skipReturnFocus: () => undefined
  })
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
      ? createElement(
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
    onValueChange?: (val: string) => void
  }) =>
    createElement('input', {
      'data-testid': 'qo-input',
      value: value ?? '',
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => onValueChange?.(event.target.value)
    }),
  CommandList: ({ children }: { children?: React.ReactNode }) =>
    createElement('div', { 'data-testid': 'qo-list' }, children),
  CommandEmpty: ({ children }: { children?: React.ReactNode }) =>
    createElement('div', { 'data-testid': 'qo-empty' }, children),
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
    createElement(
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

import QuickOpen from './QuickOpen'
import { useAppStore } from '@/store'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const roots: Root[] = []

describe('QuickOpen mounted render stability (#1) and stale deferredQuery guard (#7)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    deferredControl.holdValue = null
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
    useAppStore.setState({
      activeModal: 'quick-open',
      activeWorktreeId: 'wt-1'
    })
  })

  afterEach(async () => {
    for (const root of roots) {
      await act(async () => {
        root.unmount()
      })
    }
    roots.length = 0
    deferredControl.holdValue = null
    useAppStore.setState({ activeModal: 'none', activeWorktreeId: null })
    vi.useRealTimers()
  })

  it('converges without infinite re-renders when typing a relative direct-path hit (#1)', async () => {
    let renderCount = 0
    const onRender = (): void => {
      renderCount += 1
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(
        createElement(React.Profiler, { id: 'quick-open', onRender }, createElement(QuickOpen))
      )
    })

    const input = container.querySelector('[data-testid="qo-input"]')
    if (!(input instanceof HTMLInputElement)) {
      throw new Error('Expected Quick Open input element')
    }

    // Type a relative path not in the cached listing so useQuickOpenDirectPath stats and returns it.
    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      valueSetter?.call(input, 'src/direct-hit.ts')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(statQuickOpenDirectPathMock).toHaveBeenCalled()
    expect(renderCount).toBeLessThan(15)
    const items = Array.from(container.querySelectorAll('[data-testid="qo-item"]')).map((el) =>
      el.getAttribute('data-item-value')
    )
    expect(items).toContain('src/direct-hit.ts')
  })

  it('blocks selection and submission while query is ahead of deferredQuery (#7)', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(createElement(QuickOpen))
    })

    // Hold deferredQuery at '' while user types 'beta'.
    deferredControl.holdValue = ''
    const input = container.querySelector('[data-testid="qo-input"]')
    if (!(input instanceof HTMLInputElement)) {
      throw new Error('Expected Quick Open input element')
    }
    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      valueSetter?.call(input, 'beta')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const dialog = container.querySelector('[data-testid="qo-dialog"]')
    expect(dialog?.getAttribute('data-value')).toBe('')
    const firstItem = container.querySelector('[data-testid="qo-item"]')
    if (!(firstItem instanceof HTMLButtonElement)) {
      throw new Error('Expected Quick Open item button')
    }
    expect(firstItem.getAttribute('data-disabled')).toBe('true')

    // Attempting to submit the stale item while query !== deferredQuery must be ignored.
    await act(async () => {
      firstItem.click()
      await Promise.resolve()
    })
    expect(openQuickOpenFileMock).not.toHaveBeenCalled()

    // Release deferredQuery and trigger an input change so query === deferredQuery again.
    deferredControl.holdValue = null
    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      valueSetter?.call(input, 'beta.ts')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const readyItem = container.querySelector('[data-testid="qo-item"]')
    if (!(readyItem instanceof HTMLButtonElement)) {
      throw new Error('Expected ready Quick Open item button')
    }
    expect(readyItem.getAttribute('data-disabled')).toBe('false')
    expect(readyItem.getAttribute('data-item-value')).toBe('src/beta.ts')
    await act(async () => {
      readyItem.click()
      await Promise.resolve()
    })
    expect(openQuickOpenFileMock).toHaveBeenCalledTimes(1)
  })

  it('preserves `>` and trailing query when switching to the command palette', async () => {
    useAppStore.setState({
      activeModal: 'quick-open',
      activeWorktreeId: 'wt-1'
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(createElement(QuickOpen))
    })

    const input = container.querySelector('[data-testid="qo-input"]')
    if (!(input instanceof HTMLInputElement)) {
      throw new Error('Expected Quick Open input element')
    }
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set

    await act(async () => {
      valueSetter?.call(input, '>')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(useAppStore.getState().activeModal).toBe('command-palette')
    expect(useAppStore.getState().modalData.query).toBe('>')

    useAppStore.setState({ activeModal: 'quick-open', modalData: {} })
    await act(async () => {
      root.render(createElement(QuickOpen))
    })
    const reopenedInput = container.querySelector('[data-testid="qo-input"]')
    if (!(reopenedInput instanceof HTMLInputElement)) {
      throw new Error('Expected reopened Quick Open input element')
    }
    await act(async () => {
      valueSetter?.call(reopenedInput, '>split')
      reopenedInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(useAppStore.getState().activeModal).toBe('command-palette')
    expect(useAppStore.getState().modalData.query).toBe('>split')
  })

  it('ranks and opens literal `notes:12` ahead of `notes` when both exist in workspace', async () => {
    useRuntimeFileListMock.mockReturnValue({
      files: ['notes', 'notes:12'],
      loading: false,
      refreshing: false,
      loadError: null,
      truncated: false,
      recentError: null
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(createElement(QuickOpen))
    })

    const input = container.querySelector('[data-testid="qo-input"]')
    if (!(input instanceof HTMLInputElement)) {
      throw new Error('Expected Quick Open input element')
    }
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set

    await act(async () => {
      valueSetter?.call(input, 'notes:12')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const items = Array.from(container.querySelectorAll('[data-testid="qo-item"]')).map((el) =>
      el.getAttribute('data-item-value')
    )
    expect(items[0]).toBe('notes:12')
    expect(statQuickOpenDirectPathMock).not.toHaveBeenCalled()

    const firstItem = container.querySelector('[data-testid="qo-item"]')
    if (!(firstItem instanceof HTMLButtonElement)) {
      throw new Error('Expected first Quick Open item')
    }
    await act(async () => {
      firstItem.click()
      await Promise.resolve()
    })
    expect(openQuickOpenFileMock).toHaveBeenCalledWith(
      'notes:12',
      'wt-1',
      '/repo',
      { pathQuery: 'notes:12' },
      'notes:12',
      expect.any(Function),
      { allowDirectAbsolute: false }
    )
  })

  it('probes disk for literal `notes:12` when unlisted, and falls back to `notes` line 12 when absent', async () => {
    useRuntimeFileListMock.mockReturnValue({
      files: ['notes'],
      loading: false,
      refreshing: false,
      loadError: null,
      truncated: false,
      recentError: null
    })
    statQuickOpenDirectPathMock.mockImplementation(async (_ctx: unknown, path: string) =>
      path === 'notes:12' ? { status: 'file' as const } : { status: 'not-file' as const }
    )

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(createElement(QuickOpen))
    })

    const input = container.querySelector('[data-testid="qo-input"]')
    if (!(input instanceof HTMLInputElement)) {
      throw new Error('Expected Quick Open input element')
    }
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set

    await act(async () => {
      valueSetter?.call(input, './notes:12')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
      await Promise.resolve()
      await Promise.resolve()
    })

    const firstWhenLiteralOnDisk = container.querySelector('[data-testid="qo-item"]')
    expect(firstWhenLiteralOnDisk?.getAttribute('data-item-value')).toBe('notes:12')
    if (firstWhenLiteralOnDisk instanceof HTMLButtonElement) {
      await act(async () => {
        firstWhenLiteralOnDisk.click()
        await Promise.resolve()
      })
    }
    expect(openQuickOpenFileMock).toHaveBeenLastCalledWith(
      'notes:12',
      'wt-1',
      '/repo',
      { pathQuery: 'notes:12' },
      './notes:12',
      expect.any(Function),
      { allowDirectAbsolute: false }
    )

    // Now test when literal `notes:99` does not exist on disk -> falls back to `notes` with line 99.
    openQuickOpenFileMock.mockClear()
    useAppStore.setState({ activeModal: 'quick-open', activeWorktreeId: 'wt-1' })
    await act(async () => {
      root.render(createElement(QuickOpen))
    })
    const input2 = container.querySelector('[data-testid="qo-input"]')
    if (!(input2 instanceof HTMLInputElement)) {
      throw new Error('Expected Quick Open input element')
    }
    await act(async () => {
      valueSetter?.call(input2, 'notes:99')
      input2.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
      await Promise.resolve()
      await Promise.resolve()
    })

    const firstFallback = container.querySelector('[data-testid="qo-item"]')
    expect(firstFallback?.getAttribute('data-item-value')).toBe('notes')
    if (firstFallback instanceof HTMLButtonElement) {
      await act(async () => {
        firstFallback.click()
        await Promise.resolve()
      })
    }
    expect(openQuickOpenFileMock).toHaveBeenLastCalledWith(
      'notes',
      'wt-1',
      '/repo',
      { pathQuery: 'notes', line: 99 },
      'notes:99',
      expect.any(Function),
      { allowDirectAbsolute: false }
    )
  })

  it('waits for pending literal-vs-line probe when submitting before debounce or remote stat settles', async () => {
    useRuntimeFileListMock.mockReturnValue({
      files: ['notes'],
      loading: false,
      refreshing: false,
      loadError: null,
      truncated: false,
      recentError: null
    })

    // Case 1: Submit immediately (0ms, before 30ms debounce) while `notes:12` exists on disk.
    statQuickOpenDirectPathMock.mockImplementation(async (_ctx, path) =>
      path === 'notes:12' ? { status: 'file' } : { status: 'not-file' }
    )

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(createElement(QuickOpen))
    })

    const input = container.querySelector('[data-testid="qo-input"]')
    if (!(input instanceof HTMLInputElement)) {
      throw new Error('Expected Quick Open input element')
    }
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set

    await act(async () => {
      valueSetter?.call(input, 'notes:12')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // Do NOT advance the 30ms debounce timer; submit immediately while `notes` is still first in list.
    const immediateItem = container.querySelector('[data-testid="qo-item"]')
    expect(immediateItem?.getAttribute('data-item-value')).toBe('notes')
    if (!(immediateItem instanceof HTMLButtonElement)) {
      throw new Error('Expected immediate Quick Open item')
    }
    await act(async () => {
      immediateItem.click()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(statQuickOpenDirectPathMock).toHaveBeenCalledTimes(1)
    expect(openQuickOpenFileMock).toHaveBeenLastCalledWith(
      'notes:12',
      'wt-1',
      '/repo',
      { pathQuery: 'notes:12' },
      'notes:12',
      expect.any(Function),
      { allowDirectAbsolute: false }
    )

    // Case 2: Remote stat already in flight after 30ms debounce; submit reuses in-flight stat without duplicate call.
    openQuickOpenFileMock.mockClear()
    statQuickOpenDirectPathMock.mockClear()
    const deferredStat: { resolve: ((result: { status: 'file' | 'not-file' }) => void) | null } = {
      resolve: null
    }
    statQuickOpenDirectPathMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          deferredStat.resolve = resolve
        })
    )
    useAppStore.setState({ activeModal: 'quick-open', activeWorktreeId: 'wt-1' })
    await act(async () => {
      root.render(createElement(QuickOpen))
    })
    const input2 = container.querySelector('[data-testid="qo-input"]')
    if (!(input2 instanceof HTMLInputElement)) {
      throw new Error('Expected reopened Quick Open input')
    }
    await act(async () => {
      valueSetter?.call(input2, 'notes:12')
      input2.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(35)
    })
    expect(statQuickOpenDirectPathMock).toHaveBeenCalledTimes(1)

    const pendingItem = container.querySelector('[data-testid="qo-item"]')
    if (!(pendingItem instanceof HTMLButtonElement)) {
      throw new Error('Expected pending Quick Open item')
    }
    await act(async () => {
      pendingItem.click()
      await Promise.resolve()
    })
    // Must not open `notes` line 12 prematurely while the stat is still in flight.
    expect(openQuickOpenFileMock).not.toHaveBeenCalled()
    expect(statQuickOpenDirectPathMock).toHaveBeenCalledTimes(1)

    await act(async () => {
      deferredStat.resolve?.({ status: 'file' })
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(openQuickOpenFileMock).toHaveBeenLastCalledWith(
      'notes:12',
      'wt-1',
      '/repo',
      { pathQuery: 'notes:12' },
      'notes:12',
      expect.any(Function),
      { allowDirectAbsolute: false }
    )

    // Case 3: In-flight stat resolves `not-file` -> submits `notes` at line 12.
    openQuickOpenFileMock.mockClear()
    statQuickOpenDirectPathMock.mockClear()
    deferredStat.resolve = null
    useAppStore.setState({ activeModal: 'quick-open', activeWorktreeId: 'wt-1' })
    await act(async () => {
      root.render(createElement(QuickOpen))
    })
    const input3 = container.querySelector('[data-testid="qo-input"]')
    if (!(input3 instanceof HTMLInputElement)) {
      throw new Error('Expected third Quick Open input')
    }
    await act(async () => {
      valueSetter?.call(input3, 'notes:45')
      input3.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const fallbackItem = container.querySelector('[data-testid="qo-item"]')
    if (!(fallbackItem instanceof HTMLButtonElement)) {
      throw new Error('Expected fallback Quick Open item')
    }
    await act(async () => {
      fallbackItem.click()
      await Promise.resolve()
    })
    expect(openQuickOpenFileMock).not.toHaveBeenCalled()
    await act(async () => {
      deferredStat.resolve?.({ status: 'not-file' })
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(openQuickOpenFileMock).toHaveBeenLastCalledWith(
      'notes',
      'wt-1',
      '/repo',
      { pathQuery: 'notes', line: 45 },
      'notes:45',
      expect.any(Function),
      { allowDirectAbsolute: false }
    )
  })
})
