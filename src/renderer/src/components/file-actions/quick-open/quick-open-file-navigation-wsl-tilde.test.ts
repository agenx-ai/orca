// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const statUserOpenedPathMock = vi.hoisted(() =>
  vi.fn(async (_context: unknown, filePath: string) => ({
    size: 10,
    isDirectory: false,
    mtime: 1000,
    escapesWorktree: false,
    resolvedPath: filePath
  }))
)
const openFileMock = vi.hoisted(() => vi.fn(() => 'file-1'))

vi.mock('@/lib/files/access/user-opened-local-path', () => ({
  statUserOpenedPath: statUserOpenedPathMock
}))

vi.mock('../../right-sidebar/file-explorer/navigation/file-explorer-operation-owner', () => ({
  getFileExplorerOperationOwner: () => ({ kind: 'local' as const }),
  captureFileExplorerOperationGuard: () => ({
    route: { target: { kind: 'local' as const } },
    assertCurrent: () => undefined
  })
}))

vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => ({
      openFile: openFileMock,
      setMarkdownViewMode: vi.fn()
    })
  }
}))

import { openQuickOpenFile } from './quick-open-file-navigation'

describe('openQuickOpenFile WSL and workspace-relative tilde (~) handling (#2)', () => {
  const originalApi = window.api

  beforeEach(() => {
    statUserOpenedPathMock.mockReset().mockImplementation(async (_context, filePath: string) => ({
      size: 10,
      isDirectory: false,
      mtime: 1000,
      escapesWorktree: false,
      resolvedPath: filePath
    }))
    openFileMock.mockReset().mockReturnValue('file-1')
    Object.defineProperty(window, 'api', {
      value: {
        platform: { get: () => ({ platform: 'win32' }) }
      },
      writable: true,
      configurable: true
    })
  })

  afterEach(() => {
    Object.defineProperty(window, 'api', {
      value: originalApi,
      writable: true,
      configurable: true
    })
  })

  it('opens ~/notes.md as a workspace-relative path in a Windows WSL worktree instead of Windows homedir', async () => {
    const wslRoot = '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo'
    await openQuickOpenFile(
      '~/notes.md',
      'wt-wsl',
      wslRoot,
      { pathQuery: '~/notes.md' },
      '~/notes.md'
    )

    expect(statUserOpenedPathMock).toHaveBeenCalledTimes(1)
    const statPath = statUserOpenedPathMock.mock.calls[0]?.[1]
    expect(statPath).toContain('wsl.localhost')
    expect(statPath).toMatch(/[\\/]~[\\/]notes\.md$/)
    expect(openFileMock).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: statPath,
        relativePath: '~/notes.md'
      }),
      { requireSelectionForResult: false }
    )
  })

  it('opens list-selected ~/notes.md relative to the workspace when allowDirectAbsolute is false', async () => {
    const winRoot = 'C:\\Users\\dev\\repo'
    await openQuickOpenFile(
      '~/notes.md',
      'wt-win',
      winRoot,
      { pathQuery: 'notes' },
      'notes',
      () => undefined,
      { allowDirectAbsolute: false }
    )

    expect(statUserOpenedPathMock).toHaveBeenCalledTimes(1)
    const statPath = statUserOpenedPathMock.mock.calls[0]?.[1]
    expect(statPath).toMatch(/^C:[\\/]Users[\\/]dev[\\/]repo[\\/]~[\\/]notes\.md$/)
    expect(openFileMock).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: statPath,
        relativePath: '~/notes.md'
      }),
      { requireSelectionForResult: false }
    )
  })
})
