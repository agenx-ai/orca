// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import CommandPalette from './CommandPalette'

const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
let runWindowShortcutAction: ReturnType<typeof vi.fn>

beforeEach(() => {
  localStorage.clear()
  runWindowShortcutAction = vi.fn()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { ui: { runWindowShortcutAction } }
  })
  useAppStore.setState({
    activeModal: 'command-palette',
    modalData: {},
    activeWorktreeId: 'wt-1',
    activeTabType: 'terminal',
    keybindings: {},
    browserTabsByWorktree: {},
    activeTabIdByWorktree: {},
    terminalLayoutsByTabId: {}
  })
})

afterEach(() => {
  cleanup()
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

function commandRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'))
}

function rowTexts(rows: HTMLElement[]): string[] {
  return rows.map((row) => row.textContent ?? '')
}

describe('CommandPalette recently used commands', () => {
  it('moves two consecutively run commands into the recent group in order and removes duplicates from other commands', async () => {
    render(<CommandPalette />)
    await vi.waitFor(() => {
      expect(screen.getByText('Zoom in')).toBeTruthy()
    })

    act(() => {
      screen.getByText('Zoom in').click()
    })
    await vi.waitFor(() => {
      expect(runWindowShortcutAction).toHaveBeenCalledWith('zoom.in')
    })
    expect(useAppStore.getState().activeModal).toBe('none')

    act(() => {
      useAppStore.setState({ activeModal: 'command-palette', modalData: {} })
    })
    await vi.waitFor(() => {
      expect(screen.getByText('Open settings')).toBeTruthy()
    })
    act(() => {
      screen.getByText('Open settings').click()
    })
    await vi.waitFor(() => {
      expect(runWindowShortcutAction).toHaveBeenCalledWith('app.settings')
    })

    act(() => {
      useAppStore.setState({ activeModal: 'command-palette', modalData: {} })
    })
    await vi.waitFor(() => {
      expect(screen.getByText('recently used')).toBeTruthy()
    })

    const groups = Array.from(document.querySelectorAll<HTMLElement>('[data-slot="command-group"]'))
    expect(groups).toHaveLength(2)
    const recentRows = commandRowsFrom(groups[0])
    const otherRows = commandRowsFrom(groups[1])
    expect(rowTexts(recentRows).slice(0, 2)).toEqual([
      expect.stringContaining('Open settings'),
      expect.stringContaining('Zoom in')
    ])
    expect(recentRows).toHaveLength(2)
    expect(rowTexts(otherRows).some((text) => text.includes('Open settings'))).toBe(false)
    expect(rowTexts(otherRows).some((text) => text.includes('Zoom in'))).toBe(false)
    expect(rowTexts(commandRows()).filter((text) => text.includes('Open settings'))).toHaveLength(1)
    expect(rowTexts(commandRows()).filter((text) => text.includes('Zoom in'))).toHaveLength(1)
  })
})

function commandRowsFrom(group: HTMLElement | undefined): HTMLElement[] {
  if (!group) {
    throw new Error('missing command group')
  }
  return Array.from(group.querySelectorAll<HTMLElement>('[data-slot="command-item"]'))
}
