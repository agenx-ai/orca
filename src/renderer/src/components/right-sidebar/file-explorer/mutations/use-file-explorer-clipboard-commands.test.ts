// @vitest-environment happy-dom
import React from 'react'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useAppStore } from '@/store/index'
import type {
  ReadWindowsFileExplorerClipboardOptions,
  WindowsFileExplorerClipboardSnapshot
} from '../../../../../../shared/clipboard/windows-file-explorer-clipboard'
import { createFileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import { getFileExplorerClipboard, setFileExplorerClipboard } from './file-explorer-clipboard'

const {
  importExternalPathsToRuntimeMock,
  prepareOsFileDropPathsMock,
  pasteFileExplorerCopiesMock,
  pasteFileExplorerMovesMock,
  captureFileExplorerOperationGuardMock,
  getFileExplorerOperationOwnerMock,
  getFileExplorerOperationOwnerFromStateMock,
  copyFileToOsClipboardMock
} = vi.hoisted(() => ({
  importExternalPathsToRuntimeMock: vi.fn(),
  prepareOsFileDropPathsMock: vi.fn(),
  pasteFileExplorerCopiesMock: vi.fn(),
  pasteFileExplorerMovesMock: vi.fn(),
  captureFileExplorerOperationGuardMock: vi.fn(),
  getFileExplorerOperationOwnerMock: vi.fn(),
  getFileExplorerOperationOwnerFromStateMock: vi.fn(),
  copyFileToOsClipboardMock: vi.fn()
}))

vi.mock('@/runtime/files/imports/runtime-file-import-client', () => ({
  importExternalPathsToRuntime: importExternalPathsToRuntimeMock
}))
vi.mock('@/lib/files/drop/os-file-drop-preparation', () => ({
  prepareOsFileDropPaths: prepareOsFileDropPathsMock
}))
vi.mock('./file-explorer-paste', () => ({
  pasteFileExplorerCopies: pasteFileExplorerCopiesMock,
  pasteFileExplorerMoves: pasteFileExplorerMovesMock,
  reportFileExplorerPasteIntoSource: vi.fn()
}))
vi.mock('../navigation/file-explorer-operation-owner', () => ({
  captureFileExplorerOperationGuard: captureFileExplorerOperationGuardMock,
  getFileExplorerOperationOwner: getFileExplorerOperationOwnerMock,
  getFileExplorerOperationOwnerFromState: getFileExplorerOperationOwnerFromStateMock
}))
vi.mock('../panel/file-explorer-row-file-transfer', () => ({
  copyFileToOsClipboard: copyFileToOsClipboardMock
}))

import { useFileExplorerClipboardCommands } from './use-file-explorer-clipboard-commands'

const originalUserAgent = navigator.userAgent
const originalApi = window.api
const initialStoreState = useAppStore.getState()

function setUserAgent(value: string): void {
  Object.defineProperty(navigator, 'userAgent', { value, configurable: true })
}

function makeNode(path: string, isDirectory: boolean): TreeNode {
  return {
    name: path.slice(path.lastIndexOf('/') + 1),
    path,
    relativePath: path.slice('/repo/'.length),
    isDirectory,
    depth: path.split('/').length - 3,
    operationOwner: { kind: 'local' }
  }
}

const confirmWrapper = ({ children }: { children: React.ReactNode }): React.ReactElement =>
  React.createElement(ConfirmationDialogContext.Provider, { value: async () => true }, children)

describe('useFileExplorerClipboardCommands Windows OS paste', () => {
  let clipboardState: {
    sequenceNumber: number | null
    filePaths: string[]
    hasImage: boolean
    savedImagePath: string | null
  }
  let clipboardQueue: Promise<unknown>
  let readWindowsFileExplorerClipboardMock: ReturnType<
    typeof vi.fn<
      (
        options?: ReadWindowsFileExplorerClipboardOptions
      ) => Promise<WindowsFileExplorerClipboardSnapshot>
    >
  >
  let saveClipboardImageAsTempFileMock: ReturnType<typeof vi.fn<() => Promise<string | null>>>

  const enqueueClipboardOp = <T>(run: () => Promise<T>): Promise<T> => {
    const next = clipboardQueue.then(run, run)
    clipboardQueue = next.then(
      () => undefined,
      () => undefined
    )
    return next
  }

  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    setFileExplorerClipboard(null)
    setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')

    clipboardState = {
      sequenceNumber: 10,
      filePaths: [],
      hasImage: false,
      savedImagePath: null
    }
    clipboardQueue = Promise.resolve()

    const assertCurrent = vi.fn()
    getFileExplorerOperationOwnerMock.mockReturnValue({ kind: 'local' })
    getFileExplorerOperationOwnerFromStateMock.mockReturnValue({ kind: 'local' })
    captureFileExplorerOperationGuardMock.mockReturnValue({
      route: { target: { kind: 'local' }, expectedExecutionHostId: 'local' },
      assertCurrent
    })
    prepareOsFileDropPathsMock.mockImplementation(async (paths: string[]) => ({
      paths,
      failures: []
    }))
    importExternalPathsToRuntimeMock.mockImplementation(
      async (_ctx: unknown, sourcePaths: string[], destDir: string) => ({
        results: sourcePaths.map((sourcePath) => ({
          sourcePath,
          status: 'imported' as const,
          destPath: `${destDir}/${sourcePath.split(/[\\/]/).pop()}`,
          kind: 'file' as const,
          renamed: false
        }))
      })
    )
    pasteFileExplorerCopiesMock.mockResolvedValue(undefined)
    pasteFileExplorerMovesMock.mockResolvedValue([])
    copyFileToOsClipboardMock.mockImplementation((node: TreeNode) =>
      enqueueClipboardOp(async () => {
        const nextSeq = (clipboardState.sequenceNumber ?? 0) + 1
        clipboardState.sequenceNumber = nextSeq
        clipboardState.filePaths = [node.path]
        clipboardState.hasImage = false
        return { ok: true, sequenceNumber: nextSeq }
      })
    )

    readWindowsFileExplorerClipboardMock = vi.fn(
      (options?: ReadWindowsFileExplorerClipboardOptions) =>
        enqueueClipboardOp(async () => ({
          sequenceNumber: clipboardState.sequenceNumber,
          filePaths: options?.includeFiles === false ? [] : [...clipboardState.filePaths],
          hasImage: options?.includeFiles === false ? false : clipboardState.hasImage
        }))
    )
    saveClipboardImageAsTempFileMock = vi.fn(async () => clipboardState.savedImagePath)
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        ui: {
          readWindowsFileExplorerClipboard: readWindowsFileExplorerClipboardMock,
          saveClipboardImageAsTempFile: saveClipboardImageAsTempFileMock
        }
      }
    })
  })

  afterEach(() => {
    cleanup()
    setFileExplorerClipboard(null)
    setUserAgent(originalUserAgent)
    Object.defineProperty(window, 'api', { configurable: true, value: originalApi })
    vi.clearAllMocks()
  })

  it('imports multi-file CF_HDROP into folder, file sibling, or tree root and ignores plain text', async () => {
    const dirNode = makeNode('/repo/sub', true)
    const fileNode = makeNode('/repo/sub/existing.ts', false)
    const refreshDir = vi.fn(async () => {})
    const setSelectedPath = vi.fn()
    const moveDrop = vi.fn(async () => true)

    const { result } = renderHook(
      () =>
        useFileExplorerClipboardCommands({
          activeWorktreeId: 'wt-1',
          worktreePath: '/repo',
          displayRootPath: '/repo',
          connectionId: null,
          operationOwner: { kind: 'local' },
          rowProjection: createFileExplorerRowProjection([dirNode, fileNode]),
          selectedPaths: new Set(),
          expanded: new Set(),
          refreshDir,
          setSelectedPath,
          moveDrop
        }),
      { wrapper: confirmWrapper }
    )

    // Plain text / empty clipboard does nothing.
    act(() => result.current.paste(dirNode))
    await waitFor(() => expect(readWindowsFileExplorerClipboardMock).toHaveBeenCalledTimes(1))
    expect(importExternalPathsToRuntimeMock).not.toHaveBeenCalled()

    // Multi-file CF_HDROP into folder.
    clipboardState.sequenceNumber = 11
    clipboardState.filePaths = ['C:\\Users\\a\\one.txt', 'C:\\Users\\a\\two.txt']
    act(() => result.current.paste(dirNode))
    await waitFor(() => expect(importExternalPathsToRuntimeMock).toHaveBeenCalledTimes(1))
    expect(importExternalPathsToRuntimeMock).toHaveBeenLastCalledWith(
      expect.anything(),
      ['C:\\Users\\a\\one.txt', 'C:\\Users\\a\\two.txt'],
      '/repo/sub',
      expect.any(Object)
    )
    expect(refreshDir).toHaveBeenCalledWith('/repo/sub')
    expect(setSelectedPath).toHaveBeenCalledWith('/repo/sub/one.txt')

    // Selected file pastes into its parent directory; null pastes into tree root.
    act(() => result.current.paste(fileNode))
    await waitFor(() => expect(importExternalPathsToRuntimeMock).toHaveBeenCalledTimes(2))
    expect(importExternalPathsToRuntimeMock).toHaveBeenLastCalledWith(
      expect.anything(),
      ['C:\\Users\\a\\one.txt', 'C:\\Users\\a\\two.txt'],
      '/repo/sub',
      expect.any(Object)
    )

    act(() => result.current.paste(null))
    await waitFor(() => expect(importExternalPathsToRuntimeMock).toHaveBeenCalledTimes(3))
    expect(importExternalPathsToRuntimeMock).toHaveBeenLastCalledWith(
      expect.anything(),
      ['C:\\Users\\a\\one.txt', 'C:\\Users\\a\\two.txt'],
      '/repo',
      expect.any(Object)
    )
  })

  it('pastes screenshots via PNG temp staging and prioritizes files over image', async () => {
    const dirNode = makeNode('/repo/assets', true)
    const refreshDir = vi.fn(async () => {})
    const { result } = renderHook(
      () =>
        useFileExplorerClipboardCommands({
          activeWorktreeId: 'wt-1',
          worktreePath: '/repo',
          displayRootPath: '/repo',
          connectionId: null,
          operationOwner: { kind: 'local' },
          rowProjection: createFileExplorerRowProjection([dirNode]),
          selectedPaths: new Set(),
          expanded: new Set(),
          refreshDir,
          moveDrop: vi.fn(async () => true)
        }),
      { wrapper: confirmWrapper }
    )

    clipboardState.sequenceNumber = 12
    clipboardState.hasImage = true
    clipboardState.savedImagePath = 'C:\\Users\\a\\AppData\\Local\\Temp\\pasted-image-1.png'

    act(() => result.current.paste(dirNode))
    await waitFor(() => expect(importExternalPathsToRuntimeMock).toHaveBeenCalledTimes(1))
    expect(saveClipboardImageAsTempFileMock).toHaveBeenCalledWith()
    expect(importExternalPathsToRuntimeMock).toHaveBeenLastCalledWith(
      expect.anything(),
      ['C:\\Users\\a\\AppData\\Local\\Temp\\pasted-image-1.png'],
      '/repo/assets',
      expect.any(Object)
    )

    // Files take priority when both filePaths and hasImage are present.
    clipboardState.sequenceNumber = 13
    clipboardState.filePaths = ['C:\\Users\\a\\photo.png']
    clipboardState.hasImage = true
    act(() => result.current.paste(dirNode))
    await waitFor(() => expect(importExternalPathsToRuntimeMock).toHaveBeenCalledTimes(2))
    expect(saveClipboardImageAsTempFileMock).toHaveBeenCalledTimes(1)
    expect(importExternalPathsToRuntimeMock).toHaveBeenLastCalledWith(
      expect.anything(),
      ['C:\\Users\\a\\photo.png'],
      '/repo/assets',
      expect.any(Object)
    )
  })

  it('keeps Orca copy/cut priority across ordered publish and lets newer Windows recopy override marks', async () => {
    const fileA = makeNode('/repo/a.ts', false)
    const fileB = makeNode('/repo/b.ts', false)
    const dirNode = makeNode('/repo/dest', true)
    let releaseSlowPublish = (): void => {}
    const slowPublishGate = new Promise<void>((resolve) => {
      releaseSlowPublish = resolve
    })
    copyFileToOsClipboardMock.mockImplementationOnce((node: TreeNode) =>
      enqueueClipboardOp(async () => {
        await slowPublishGate
        const nextSeq = (clipboardState.sequenceNumber ?? 0) + 1
        clipboardState.sequenceNumber = nextSeq
        clipboardState.filePaths = [node.path]
        clipboardState.hasImage = false
        return { ok: true, sequenceNumber: nextSeq }
      })
    )

    const { result } = renderHook(
      () =>
        useFileExplorerClipboardCommands({
          activeWorktreeId: 'wt-1',
          worktreePath: '/repo',
          displayRootPath: '/repo',
          connectionId: null,
          operationOwner: { kind: 'local' },
          rowProjection: createFileExplorerRowProjection([fileA, fileB, dirNode]),
          selectedPaths: new Set(),
          expanded: new Set(),
          refreshDir: vi.fn(async () => {}),
          moveDrop: vi.fn(async () => true)
        }),
      { wrapper: confirmWrapper }
    )

    // Start slow Copy A, then immediately Cut B before Copy A's Set-Clipboard finishes.
    act(() => result.current.copy(fileA))
    act(() => result.current.cut(fileB))
    releaseSlowPublish()

    // Pasting right after Cut B must run internal Cut B, not mistake Copy A's publish for external copy.
    act(() => result.current.paste(dirNode))
    await waitFor(() => expect(pasteFileExplorerMovesMock).toHaveBeenCalledTimes(1))
    expect(importExternalPathsToRuntimeMock).not.toHaveBeenCalled()

    // Copy A alone: internal Copy A wins when Windows clipboard sequence has not changed.
    act(() => result.current.copy(fileA))
    act(() => result.current.paste(dirNode))
    await waitFor(() => expect(pasteFileExplorerCopiesMock).toHaveBeenCalledTimes(1))
    expect(importExternalPathsToRuntimeMock).not.toHaveBeenCalled()

    // Re-copying the exact same file path in Windows Explorer advances sequence -> overrides and clears mark.
    clipboardState.sequenceNumber = 21
    clipboardState.filePaths = [fileA.path]
    act(() => result.current.paste(dirNode))
    await waitFor(() => expect(importExternalPathsToRuntimeMock).toHaveBeenCalledTimes(1))
    expect(importExternalPathsToRuntimeMock).toHaveBeenLastCalledWith(
      expect.anything(),
      [fileA.path],
      '/repo/dest',
      expect.any(Object)
    )
    expect(getFileExplorerClipboard()).toBeNull()

    // Plain-text Windows copy after an internal Cut advances sequence -> clears stale Cut without moving or importing.
    act(() => result.current.cut(fileB))
    await waitFor(() => expect(getFileExplorerClipboard()?.cut).toBe(true))
    clipboardState.sequenceNumber = 22
    clipboardState.filePaths = []
    clipboardState.hasImage = false
    act(() => result.current.paste(dirNode))
    await waitFor(() => expect(getFileExplorerClipboard()).toBeNull())
    expect(pasteFileExplorerMovesMock).toHaveBeenCalledTimes(1)
    expect(importExternalPathsToRuntimeMock).toHaveBeenCalledTimes(1)
  })

  it('skips Windows OS paste when allowOsPaste is false or on non-Windows platforms', async () => {
    const fileA = makeNode('/repo/a.ts', false)
    const dirNode = makeNode('/repo/dest', true)
    clipboardState.sequenceNumber = 30
    clipboardState.filePaths = ['C:\\Users\\a\\external.txt']

    const { result, unmount } = renderHook(
      () =>
        useFileExplorerClipboardCommands({
          activeWorktreeId: 'wt-1',
          worktreePath: '/repo',
          displayRootPath: '/repo',
          connectionId: null,
          operationOwner: { kind: 'local' },
          rowProjection: createFileExplorerRowProjection([fileA, dirNode]),
          selectedPaths: new Set(),
          expanded: new Set(),
          refreshDir: vi.fn(async () => {}),
          moveDrop: vi.fn(async () => true)
        }),
      { wrapper: confirmWrapper }
    )

    // Without tree focus, Ctrl+V passes allowOsPaste: false and does not read Windows OS clipboard.
    act(() => result.current.paste(dirNode, { allowOsPaste: false }))
    expect(readWindowsFileExplorerClipboardMock).not.toHaveBeenCalled()
    expect(importExternalPathsToRuntimeMock).not.toHaveBeenCalled()

    // Internal marks still paste when allowOsPaste is false.
    act(() => result.current.copy(fileA))
    act(() => result.current.paste(dirNode, { allowOsPaste: false }))
    await waitFor(() => expect(pasteFileExplorerCopiesMock).toHaveBeenCalledTimes(1))
    unmount()

    // Non-Windows platforms never invoke Windows OS clipboard reads.
    setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')
    setFileExplorerClipboard(null)
    readWindowsFileExplorerClipboardMock.mockClear()

    const mac = renderHook(
      () =>
        useFileExplorerClipboardCommands({
          activeWorktreeId: 'wt-1',
          worktreePath: '/repo',
          displayRootPath: '/repo',
          connectionId: null,
          operationOwner: { kind: 'local' },
          rowProjection: createFileExplorerRowProjection([dirNode]),
          selectedPaths: new Set(),
          expanded: new Set(),
          refreshDir: vi.fn(async () => {}),
          moveDrop: vi.fn(async () => true)
        }),
      { wrapper: confirmWrapper }
    )

    expect(mac.result.current.canPaste).toBe(false)
    act(() => mac.result.current.paste(dirNode))
    expect(readWindowsFileExplorerClipboardMock).not.toHaveBeenCalled()
    expect(importExternalPathsToRuntimeMock).not.toHaveBeenCalled()
  })
})
