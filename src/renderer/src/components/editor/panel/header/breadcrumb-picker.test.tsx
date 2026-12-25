// @vitest-environment happy-dom
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'
import type * as LayoutApplySendModule from '@/runtime/workspace-layout/commands/layout-apply-send'
import type * as RuntimeTerminalArtifactGrantModule from '@/runtime/files/grants/runtime-terminal-artifact-grant'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { Tab, TabGroup } from '../../../../../../shared/workspace-layout/tab-groups/tab-types'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { useAppStore } from '@/store/index'
import { EditorPanelHeaderPath } from './EditorPanelHeaderPath'
import { useEditorBreadcrumbPicker } from './use-editor-breadcrumb-picker'
import { useOutsideProjectBreadcrumb } from './use-outside-project-breadcrumb'
import { clearOutsideProjectPathFlavorCache } from './outside-project-path-flavor-cache'

const callRuntimeRpcMock = vi.hoisted(() => vi.fn())
const hostSavesGrantedFilesMock = vi.hoisted(() => vi.fn(async (_environmentId: string) => true))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeRpcCallModule>()
  return {
    ...actual,
    callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
  }
})
vi.mock('@/runtime/files/grants/runtime-terminal-artifact-grant', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeTerminalArtifactGrantModule>()
  return {
    ...actual,
    hostSavesGrantedFiles: (environmentId: string) => hostSavesGrantedFilesMock(environmentId)
  }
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

const HOST_A: ExecutionHostId = 'runtime:env-a'
const HOST_B: ExecutionHostId = 'runtime:env-b'
const WT_A = 'repo-a::/host-a/work'
const WT_B = 'repo-b::/host-b/work'
const GROUP_A_LEFT = 'group-a-left'
const GROUP_A_RIGHT = 'group-a-right'
const GROUP_B = 'group-b'
const VIEW_A_RIGHT = 'view-a-right'
const initialAppState = useAppStore.getInitialState()
const originalApi = window.api

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function seedPairedHosts(): { fileA: OpenFile; fileB: OpenFile } {
  const fileA: OpenFile = {
    id: 'file-a',
    filePath: '/host-a/work/src/app.ts',
    relativePath: 'src/app.ts',
    worktreeId: WT_A,
    runtimeEnvironmentId: 'env-a',
    language: 'typescript',
    mode: 'edit',
    isDirty: false
  }
  const fileB: OpenFile = {
    id: 'file-b',
    filePath: '/host-b/work/src/app.ts',
    relativePath: 'src/app.ts',
    worktreeId: WT_B,
    runtimeEnvironmentId: 'env-b',
    language: 'typescript',
    mode: 'edit',
    isDirty: false
  }
  const tabA: Tab = {
    id: VIEW_A_RIGHT,
    entityId: fileA.id,
    groupId: GROUP_A_RIGHT,
    worktreeId: WT_A,
    contentType: 'editor',
    label: 'app.ts',
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 1
  }
  const groupALeft: TabGroup = {
    id: GROUP_A_LEFT,
    worktreeId: WT_A,
    activeTabId: null,
    tabOrder: []
  }
  const groupARight: TabGroup = {
    id: GROUP_A_RIGHT,
    worktreeId: WT_A,
    activeTabId: tabA.id,
    tabOrder: [tabA.id]
  }
  const groupB: TabGroup = {
    id: GROUP_B,
    worktreeId: WT_B,
    activeTabId: null,
    tabOrder: []
  }
  useAppStore.setState(initialAppState, true)
  useAppStore.setState({
    repos: [
      {
        id: 'repo-a',
        path: '/host-a/work',
        displayName: 'Repo A',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: HOST_A
      },
      {
        id: 'repo-b',
        path: '/host-b/work',
        displayName: 'Repo B',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: HOST_B
      }
    ],
    worktreesByRepo: {
      'repo-a': [
        makeWorktree({
          id: WT_A,
          repoId: 'repo-a',
          path: '/host-a/work',
          hostId: HOST_A
        })
      ],
      'repo-b': [
        makeWorktree({
          id: WT_B,
          repoId: 'repo-b',
          path: '/host-b/work',
          hostId: HOST_B
        })
      ]
    },
    activeWorktreeId: WT_B,
    activeWorkspaceExecutionHostId: HOST_B,
    activeGroupIdByWorktree: { [WT_A]: GROUP_A_LEFT, [WT_B]: GROUP_B },
    groupsByWorktree: {
      [WT_A]: [groupALeft, groupARight],
      [WT_B]: [groupB]
    },
    unifiedTabsByWorktree: { [WT_A]: [tabA], [WT_B]: [] },
    openFiles: [fileA, fileB],
    activeFileId: fileB.id,
    activeFileIdByWorktree: { [WT_A]: fileA.id, [WT_B]: fileB.id },
    runtimeEnvironments: [
      publicRuntimeEnvironment({ id: 'env-a', name: 'Host A' }),
      publicRuntimeEnvironment({ id: 'env-b', name: 'Host B' })
    ],
    runtimeEnvironmentCatalogHydrated: true
  })
  return { fileA, fileB }
}

function openedFileTab(filePath: string): { file: OpenFile | undefined; tab: Tab | undefined } {
  const state = useAppStore.getState()
  const file = state.openFiles.find((entry) => entry.filePath === filePath)
  const tab = state.unifiedTabsByWorktree[WT_A]?.find((entry) => entry.entityId === file?.id)
  return { file, tab }
}

function requireNode(
  rows: ReturnType<ReturnType<typeof useEditorBreadcrumbPicker>['rows']['filter']> extends never
    ? never
    : ReturnType<typeof useEditorBreadcrumbPicker>['rows'],
  name: string
) {
  const row = rows.find((entry) => entry.kind === 'node' && entry.node.name === name)
  if (!row || row.kind !== 'node') {
    throw new Error(`Expected tree node ${name}`)
  }
  return row.node
}

beforeEach(() => {
  Object.defineProperty(window, 'api', {
    value: {
      platform: { get: () => ({ platform: 'linux' }) }
    },
    configurable: true,
    writable: true
  })
  callRuntimeRpcMock.mockReset()
  hostSavesGrantedFilesMock.mockReset().mockResolvedValue(true)
  clearOutsideProjectPathFlavorCache()
  useAppStore.setState(initialAppState, true)
})

afterEach(() => {
  cleanup()
  clearOutsideProjectPathFlavorCache()
  useAppStore.setState(initialAppState, true)
  Object.defineProperty(window, 'api', {
    value: originalApi,
    configurable: true,
    writable: true
  })
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

describe('breadcrumb picker paired hosts and split groups', () => {
  it('lists and reads a symlink directory from the tab host, then opens its child as a preview in the initiating split group rather than the active host', async () => {
    const { fileA } = seedPairedHosts()
    callRuntimeRpcMock.mockImplementation(
      async (_target: unknown, method: string, params: unknown) => {
        if (method === 'files.stat') {
          return { size: 0, mtime: 0, isDirectory: true, isSymlink: true }
        }
        if (method === 'files.readDir' && isRecord(params)) {
          if (params.relativePath === 'src') {
            return [
              { name: 'linked', isDirectory: false, isSymlink: true },
              { name: 'plain.ts', isDirectory: false, isSymlink: false }
            ]
          }
          if (params.relativePath === 'src/linked') {
            return [{ name: 'inside.ts', isDirectory: false, isSymlink: false }]
          }
        }
        throw new Error(`unexpected RPC ${method}`)
      }
    )
    const onClose = vi.fn()
    const { result } = renderHook(() =>
      useEditorBreadcrumbPicker({
        activeFile: fileA,
        viewStateId: VIEW_A_RIGHT,
        ownerWorktreeId: WT_A,
        executionHostId: HOST_A,
        worktreePath: '/host-a/work',
        segment: {
          name: 'app.ts',
          path: '/host-a/work/src/app.ts',
          parentDirPath: '/host-a/work/src',
          isFile: true
        },
        onClose
      })
    )

    await waitFor(() => {
      expect(result.current.rows.some((row) => row.kind === 'node')).toBe(true)
    })
    expect(result.current.rows.map((row) => (row.kind === 'node' ? row.node.name : ''))).toContain(
      'linked'
    )
    const initialRead = callRuntimeRpcMock.mock.calls.find(
      (call) => call[1] === 'files.readDir' && isRecord(call[2]) && call[2].relativePath === 'src'
    )
    expect(initialRead?.[0]).toEqual({ kind: 'environment', environmentId: 'env-a' })
    expect(initialRead?.[2]).toMatchObject({
      worktree: 'id:repo-a::/host-a/work',
      relativePath: 'src'
    })
    expect(
      callRuntimeRpcMock.mock.calls.every(
        (call) => isRecord(call[0]) && call[0].environmentId === 'env-a'
      )
    ).toBe(true)

    await act(async () => {
      await result.current.activateNode(requireNode(result.current.rows, 'linked'))
    })
    await waitFor(() => {
      expect(
        result.current.rows.some((row) => row.kind === 'node' && row.node.name === 'inside.ts')
      ).toBe(true)
    })
    const statCall = callRuntimeRpcMock.mock.calls.find((call) => call[1] === 'files.stat')
    expect(statCall?.[0]).toEqual({ kind: 'environment', environmentId: 'env-a' })
    expect(statCall?.[2]).toMatchObject({
      worktree: 'id:repo-a::/host-a/work',
      relativePath: 'src/linked'
    })
    const linkedRead = callRuntimeRpcMock.mock.calls.find(
      (call) =>
        call[1] === 'files.readDir' && isRecord(call[2]) && call[2].relativePath === 'src/linked'
    )
    expect(linkedRead?.[0]).toEqual({ kind: 'environment', environmentId: 'env-a' })
    expect(
      result.current.dirCache['/host-a/work/src/linked']?.children.map((node) => node.name)
    ).toEqual(['inside.ts'])

    await act(async () => {
      await result.current.activateNode(requireNode(result.current.rows, 'inside.ts'))
    })
    const { file, tab } = openedFileTab('/host-a/work/src/linked/inside.ts')
    expect(file).toMatchObject({
      runtimeEnvironmentId: 'env-a',
      worktreeId: WT_A,
      isPreview: true
    })
    expect(tab).toMatchObject({ groupId: GROUP_A_RIGHT, isPreview: true })
    expect(tab?.groupId).not.toBe(GROUP_A_LEFT)
    const state = useAppStore.getState()
    expect(
      state.groupsByWorktree[WT_A]?.find((group) => group.id === GROUP_A_LEFT)?.tabOrder
    ).toEqual([])
    expect(
      state.groupsByWorktree[WT_A]?.find((group) => group.id === GROUP_A_RIGHT)?.tabOrder
    ).toContain(tab?.id)
    expect(state.unifiedTabsByWorktree[WT_B]).toEqual([])
    expect(onClose).toHaveBeenCalled()
    expect(
      callRuntimeRpcMock.mock.calls.every(
        (call) => isRecord(call[0]) && call[0].environmentId === 'env-a'
      )
    ).toBe(true)
  })
})

describe('outside-project server listing and open routing', () => {
  it('lists and opens an outside-project file through the tab host RPCs and previews it in the initiating group', async () => {
    const { fileA } = seedPairedHosts()
    const outsideFile: OpenFile = {
      ...fileA,
      id: 'outside-file-a',
      filePath: '/outside/notes.md',
      relativePath: '/outside/notes.md',
      language: 'markdown'
    }
    const outsideTab: Tab = {
      id: 'view-outside-right',
      entityId: outsideFile.id,
      groupId: GROUP_A_RIGHT,
      worktreeId: WT_A,
      contentType: 'editor',
      label: 'notes.md',
      customLabel: null,
      color: null,
      sortOrder: 1,
      createdAt: 2
    }
    useAppStore.setState((state) => ({
      openFiles: [...state.openFiles, outsideFile],
      unifiedTabsByWorktree: {
        ...state.unifiedTabsByWorktree,
        [WT_A]: [...(state.unifiedTabsByWorktree[WT_A] ?? []), outsideTab]
      },
      groupsByWorktree: {
        ...state.groupsByWorktree,
        [WT_A]: (state.groupsByWorktree[WT_A] ?? []).map((group) =>
          group.id === GROUP_A_RIGHT
            ? { ...group, tabOrder: [...group.tabOrder, outsideTab.id] }
            : group
        )
      }
    }))
    callRuntimeRpcMock.mockImplementation(
      async (_target: unknown, method: string, params: unknown) => {
        if (method === 'files.browseServerDir') {
          return {
            resolvedPath: '/outside',
            pathFlavor: 'posix',
            entries: [{ name: 'target.md', isDirectory: false, isSymlink: false }]
          }
        }
        if (method === 'files.resolveTerminalPath' && isRecord(params)) {
          return {
            worktree: 'id:repo-a::/host-a/work',
            relativePath: null,
            absolutePath: '/outside/target.md',
            exists: true,
            isDirectory: false,
            openTarget: {
              kind: 'absolute-file',
              provider: 'ssh',
              absolutePath: '/outside/target.md',
              grantId: 'grant-1'
            }
          }
        }
        throw new Error(`unexpected RPC ${method}`)
      }
    )
    const onClose = vi.fn()
    const { result } = renderHook(() =>
      useEditorBreadcrumbPicker({
        activeFile: outsideFile,
        viewStateId: 'view-outside-right',
        ownerWorktreeId: WT_A,
        executionHostId: HOST_A,
        worktreePath: '/host-a/work',
        segment: {
          name: 'notes.md',
          path: '/outside/notes.md',
          parentDirPath: '/outside',
          isFile: true
        },
        outsideProject: true,
        outsideProjectEnvironmentId: 'env-a',
        outsideProjectPathFlavor: 'posix',
        onClose
      })
    )

    await waitFor(() => {
      expect(
        result.current.rows.some((row) => row.kind === 'node' && row.node.name === 'target.md')
      ).toBe(true)
    })
    const browseCall = callRuntimeRpcMock.mock.calls.find(
      (call) => call[1] === 'files.browseServerDir'
    )
    expect(browseCall?.[0]).toEqual({ kind: 'environment', environmentId: 'env-a' })
    expect(browseCall?.[2]).toEqual({ path: '/outside/' })
    expect(browseCall?.[3]).toEqual({ timeoutMs: 15000 })

    const targetNode = requireNode(result.current.rows, 'target.md')
    expect(targetNode.outsideProject).toBe(true)
    await act(async () => {
      await result.current.activateNode(targetNode)
    })
    const resolveCall = callRuntimeRpcMock.mock.calls.find(
      (call) => call[1] === 'files.resolveTerminalPath'
    )
    expect(resolveCall?.[0]).toEqual({ kind: 'environment', environmentId: 'env-a' })
    expect(resolveCall?.[2]).toMatchObject({
      worktree: 'id:repo-a::/host-a/work',
      pathText: '/outside/target.md'
    })
    expect(hostSavesGrantedFilesMock).toHaveBeenCalledWith('env-a')
    const { file, tab } = openedFileTab('/outside/target.md')
    expect(file).toMatchObject({
      runtimeEnvironmentId: 'env-a',
      terminalArtifactGrantId: 'grant-1',
      isPreview: true
    })
    expect(tab).toMatchObject({ groupId: GROUP_A_RIGHT, isPreview: true })
    expect(
      useAppStore.getState().groupsByWorktree[WT_A]?.find((group) => group.id === GROUP_A_LEFT)
        ?.tabOrder
    ).toEqual([])
    expect(onClose).toHaveBeenCalled()
    expect(
      callRuntimeRpcMock.mock.calls.every(
        (call) => isRecord(call[0]) && call[0].environmentId === 'env-a'
      )
    ).toBe(true)
  })

  it('offers no breadcrumb dropdown for an outside-project file opened over direct SSH', () => {
    const file = seedPairedHosts().fileA
    const sshFile: OpenFile = {
      ...file,
      id: 'ssh-outside-file',
      filePath: '/srv/outside/readme.md',
      relativePath: '/srv/outside/readme.md',
      externalSshTargetId: 'box'
    }
    useAppStore.setState({ openFiles: [sshFile, ...useAppStore.getState().openFiles] })
    render(
      <EditorPanelHeaderPath
        activeFile={sshFile}
        viewStateId={VIEW_A_RIGHT}
        copiedPathVisible={false}
        canShowMarkdownPreview={false}
        onCopyPath={() => {}}
        onOpenMarkdownPreview={() => {}}
      />
    )
    expect(document.querySelector('nav[aria-label="File path navigation"]')).toBeNull()
    expect(document.querySelectorAll('[data-editor-breadcrumb-segment]')).toHaveLength(0)
    expect(document.querySelector('button.editor-header-path')).not.toBeNull()
  })

  it('retries the path flavor probe when the first open fails and shows the outside breadcrumb path on the second open', async () => {
    const { fileA } = seedPairedHosts()
    const outsideFile: OpenFile = {
      ...fileA,
      id: 'probe-outside-file',
      filePath: '/srv/outside/notes.md',
      relativePath: '/srv/outside/notes.md',
      language: 'markdown'
    }
    callRuntimeRpcMock.mockRejectedValueOnce(new Error('host asleep'))
    const first = renderHook(() =>
      useOutsideProjectBreadcrumb({ activeFile: outsideFile, worktreePath: '/host-a/work' })
    )
    await waitFor(() => {
      expect(callRuntimeRpcMock).toHaveBeenCalledTimes(1)
    })
    expect(first.result.current.outsideProjectPathFlavor).toBeNull()
    expect(first.result.current.outsideProjectPathSupported).toBe(true)
    first.unmount()

    callRuntimeRpcMock.mockResolvedValueOnce({
      resolvedPath: '/home/me',
      entries: [],
      pathFlavor: 'posix'
    })
    const second = renderHook(() =>
      useOutsideProjectBreadcrumb({ activeFile: outsideFile, worktreePath: '/host-a/work' })
    )
    await waitFor(() => {
      expect(second.result.current.outsideProjectPathFlavor).toBe('posix')
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(2)
    const probeCall = callRuntimeRpcMock.mock.calls[1]
    expect(probeCall?.[0]).toEqual({ kind: 'environment', environmentId: 'env-a' })
    expect(probeCall?.[1]).toBe('files.browseServerDir')
    expect(probeCall?.[2]).toEqual({ path: '~' })
    expect(second.result.current.eligibleForBreadcrumbs).toBe(true)
    expect(second.result.current.normalizedFilePath).toBe('/srv/outside/notes.md')
    second.unmount()
  })
})
