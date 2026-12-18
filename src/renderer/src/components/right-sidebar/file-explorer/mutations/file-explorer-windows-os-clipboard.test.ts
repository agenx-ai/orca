// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OsFileDropSequence } from '@/lib/files/drop/use-os-file-drop-owner'
import type { FileExplorerImportDestination } from './useFileExplorerImport'

const { prepareOsFileDropPathsMock, importPreparedFileExplorerPathsMock, reportImportErrorMock } =
  vi.hoisted(() => ({
    prepareOsFileDropPathsMock: vi.fn(),
    importPreparedFileExplorerPathsMock: vi.fn(),
    reportImportErrorMock: vi.fn()
  }))

vi.mock('@/lib/files/drop/os-file-drop-preparation', () => ({
  prepareOsFileDropPaths: prepareOsFileDropPathsMock
}))
vi.mock('./useFileExplorerImport', () => ({
  importPreparedFileExplorerPaths: importPreparedFileExplorerPathsMock,
  reportFileExplorerImportError: reportImportErrorMock
}))

import {
  hasNewerWindowsOsClipboardSinceMark,
  importWindowsOsClipboardSnapshot
} from './file-explorer-windows-os-clipboard'

function makeDestination(): FileExplorerImportDestination {
  return {
    worktreeId: 'wt-1',
    worktreePath: '/repo',
    destinationDir: '/repo/sub',
    historyMark: 0,
    guard: {
      route: { target: { kind: 'local' }, expectedExecutionHostId: 'local' },
      assertCurrent: vi.fn()
    }
  }
}

function makeImportDeps() {
  return {
    refreshDir: vi.fn(async () => {}),
    getShownScope: () => ({ worktreeId: 'wt-1', displayRootPath: '/repo' }),
    setSelectedPath: vi.fn(),
    onBeforeImport: vi.fn()
  }
}

describe('file-explorer-windows-os-clipboard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    prepareOsFileDropPathsMock.mockImplementation(async (paths: string[]) => ({
      paths,
      failures: []
    }))
    importPreparedFileExplorerPathsMock.mockResolvedValue(undefined)
  })

  it('detects newer Windows clipboard writes via sequence number changes including same-file recopy', () => {
    expect(hasNewerWindowsOsClipboardSinceMark(43, 42)).toBe(true)
    expect(hasNewerWindowsOsClipboardSinceMark(42, 42)).toBe(false)
    expect(hasNewerWindowsOsClipboardSinceMark(null, 42)).toBe(false)
    expect(hasNewerWindowsOsClipboardSinceMark(42, null)).toBe(false)
    expect(hasNewerWindowsOsClipboardSinceMark(42, undefined)).toBe(false)
  })

  it('stages clipboard screenshots immediately before waiting on an in-flight upload queue', async () => {
    let releasePreviousUpload = (): void => {}
    const pendingUpload = new Promise<void>((resolve) => {
      releasePreviousUpload = resolve
    })
    const sequence: OsFileDropSequence = { deliveryTail: pendingUpload }
    const saveClipboardImageAsTempFile = vi.fn(async () => 'C:\\temp\\screenshot-1.png')

    await importWindowsOsClipboardSnapshot({
      snapshot: { sequenceNumber: 50, filePaths: [], hasImage: true },
      destination: makeDestination(),
      sequence,
      importDeps: makeImportDeps(),
      saveClipboardImageAsTempFile
    })

    // PNG staging happened right away even though the previous upload has not finished yet.
    expect(saveClipboardImageAsTempFile).toHaveBeenCalledTimes(1)
    expect(importPreparedFileExplorerPathsMock).not.toHaveBeenCalled()

    releasePreviousUpload()
    await sequence.deliveryTail

    expect(importPreparedFileExplorerPathsMock).toHaveBeenCalledTimes(1)
    expect(importPreparedFileExplorerPathsMock).toHaveBeenCalledWith(
      { paths: ['C:\\temp\\screenshot-1.png'], failures: [] },
      expect.objectContaining({ destinationDir: '/repo/sub' }),
      expect.any(Object)
    )
  })

  it('reports immediate screenshot staging failures without enqueuing an import', async () => {
    const sequence: OsFileDropSequence = { deliveryTail: Promise.resolve() }
    const error = new Error('Clipboard image is too large')

    await importWindowsOsClipboardSnapshot({
      snapshot: { sequenceNumber: 51, filePaths: [], hasImage: true },
      destination: makeDestination(),
      sequence,
      importDeps: makeImportDeps(),
      saveClipboardImageAsTempFile: async () => {
        throw error
      }
    })
    await sequence.deliveryTail

    expect(reportImportErrorMock).toHaveBeenCalledWith(error)
    expect(importPreparedFileExplorerPathsMock).not.toHaveBeenCalled()
  })
})
