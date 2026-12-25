// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createFolderNestedGitSelector,
  FOLDER_ROOT_REPO_PATH
} from '../../../../../../shared/folder-workspaces/folder-nested-git'
import { FILES_NESTED_SELECTOR_RUNTIME_CAPABILITY } from '../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { FsChangedPayload } from '../../../../../../shared/file-watch/filesystem-change-event'
import type { RuntimeStatus } from '../../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RuntimeRpcResponse } from '../../../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { toRuntimeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { clearRuntimeCompatibilityCache } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import type { EditorExternalWatchTarget } from './editor-external-watch-targets'
import { subscribeEditorRuntimeFileWatch } from './editor-runtime-file-watch'
import { useEditorExternalWatch } from '@/hooks/useEditorExternalWatch'
import { useEditorPanelContentState } from '../../loading/useEditorPanelContentState'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { useAppStore } from '@/store/index'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'

const subscribeMock = vi.hoisted(() => vi.fn())

vi.mock('@/runtime/hosts/connections/runtime-host-contact-regained', () => ({
  subscribeRuntimeHostContactRegained: () => () => {}
}))

const ENV_ID = 'env-nested-watch'
const HOST_ID = toRuntimeExecutionHostId(ENV_ID)
const FOLDER_SELECTOR = 'folder:f1'
const FOLDER_PATH = '/work/folder'
const NESTED_RELATIVE = 'libs/core'
const NESTED_SELECTOR = createFolderNestedGitSelector(FOLDER_SELECTOR, NESTED_RELATIVE)
const NESTED_PATH = `${FOLDER_PATH}/${NESTED_RELATIVE}`
const ROOT_SELECTOR = createFolderNestedGitSelector(FOLDER_SELECTOR, FOLDER_ROOT_REPO_PATH)
const NESTED_FILE = `${NESTED_PATH}/src/a.ts`
const ROOT_SIBLING_FILE = `${FOLDER_PATH}/src/other.ts`
const initialAppState = useAppStore.getInitialState()

type RuntimeTarget = EditorExternalWatchTarget & { runtimeEnvironmentId: string }
type WatchSubscriptionRequest = {
  selector: string
  method: string
  params?: { worktree?: string; batchCadence?: string }
  timeoutMs?: number
}
function isWatchSubscriptionRequest(request: unknown): request is WatchSubscriptionRequest {
  return (
    typeof request === 'object' &&
    request !== null &&
    'method' in request &&
    typeof request.method === 'string'
  )
}

type WatchSubscriptionCallbacks = {
  onResponse: (response: RuntimeRpcResponse<unknown>) => void
  onError?: (error: { code: string; message: string }) => void
  onClose?: () => void
}
type WatchSubscription = {
  request: WatchSubscriptionRequest
  callbacks: WatchSubscriptionCallbacks
  unsubscribe: ReturnType<typeof vi.fn>
}

function serveHost(withNestedSelector: boolean): RuntimeStatus {
  const response = createCompatibleRuntimeStatusResponse('runtime-watch')
  response.result.capabilities = (response.result.capabilities ?? []).filter(
    (capability) => withNestedSelector || capability !== FILES_NESTED_SELECTOR_RUNTIME_CAPABILITY
  )
  return response.result
}

function nestedTarget(): RuntimeTarget {
  return {
    worktreeId: NESTED_SELECTOR,
    worktreePath: NESTED_PATH,
    connectionId: undefined,
    runtimeEnvironmentId: ENV_ID,
    nestedFallback: { worktreeId: FOLDER_SELECTOR, worktreePath: FOLDER_PATH }
  }
}

function rootTarget(): RuntimeTarget {
  return {
    worktreeId: ROOT_SELECTOR,
    worktreePath: FOLDER_PATH,
    connectionId: undefined,
    runtimeEnvironmentId: ENV_ID,
    nestedFallback: { worktreeId: FOLDER_SELECTOR, worktreePath: FOLDER_PATH }
  }
}

function captureSubscriptions(): {
  subscriptions: WatchSubscription[]
  stops: ReturnType<typeof vi.fn>[]
} {
  const subscriptions: WatchSubscription[] = []
  const stops: ReturnType<typeof vi.fn>[] = []
  subscribeMock.mockImplementation(
    async (request: WatchSubscriptionRequest, callbacks: WatchSubscriptionCallbacks) => {
      const stop = vi.fn()
      subscriptions.push({ request, callbacks, unsubscribe: stop })
      stops.push(stop)
      return {
        unsubscribe: stop,
        sendBinary: vi.fn(),
        trySendBinary: vi.fn(async () => true)
      }
    }
  )
  return { subscriptions, stops }
}

function changedFrame(args: {
  worktree: string
  events: FsChangedPayload['events']
}): RuntimeRpcResponse<unknown> {
  return {
    id: 'watch-frame',
    ok: true,
    result: {
      type: 'changed',
      worktree: args.worktree,
      events: args.events
    },
    _meta: { runtimeId: 'runtime-watch' }
  }
}

function okFrame(result: unknown): RuntimeRpcResponse<unknown> {
  return {
    id: 'response',
    ok: true,
    result,
    _meta: { runtimeId: 'runtime-watch' }
  }
}

function watchSelectorParam(subscription: WatchSubscription | undefined): string | undefined {
  return subscription?.request.params?.worktree
}

describe('nested runtime watch selector and folder fallback', () => {
  let statusCall: ReturnType<typeof vi.fn>
  let currentStatus: RuntimeStatus

  beforeEach(() => {
    clearRuntimeCompatibilityCache()
    subscribeMock.mockReset()
    currentStatus = serveHost(true)
    statusCall = vi.fn(async () => ({
      ...createCompatibleRuntimeStatusResponse('runtime-watch'),
      result: currentStatus
    }))
    vi.stubGlobal('api', {
      runtimeEnvironments: { call: statusCall, subscribe: subscribeMock },
      fs: { onFsChanged: vi.fn(() => () => {}), onFileChanged: vi.fn(() => () => {}) }
    })
  })

  afterEach(() => {
    clearRuntimeCompatibilityCache()
    vi.unstubAllGlobals()
  })

  it('watches a nested repository through its own selector on a host with files.nestedSelector.v1', async () => {
    currentStatus = serveHost(true)
    const { subscriptions, stops } = captureSubscriptions()
    const onPayload = vi.fn()
    const dispose = subscribeEditorRuntimeFileWatch(nestedTarget(), onPayload, vi.fn(), vi.fn())

    await waitFor(() => expect(subscriptions).toHaveLength(1))
    expect(statusCall).toHaveBeenCalledWith(
      expect.objectContaining({
        selector: ENV_ID,
        method: 'status.get'
      })
    )
    expect(subscriptions[0]?.request).toMatchObject({
      selector: ENV_ID,
      method: 'files.watch',
      params: {
        worktree: `id:${NESTED_SELECTOR}`,
        batchCadence: 'interval'
      },
      timeoutMs: 15_000
    })

    const payload: FsChangedPayload = {
      worktreePath: NESTED_PATH,
      events: [{ kind: 'update', absolutePath: NESTED_FILE }]
    }
    subscriptions[0]?.callbacks.onResponse(
      changedFrame({ worktree: `id:${NESTED_SELECTOR}`, events: payload.events })
    )
    expect(onPayload).toHaveBeenCalledWith(payload)

    dispose()
    await waitFor(() => expect(stops[0]).toHaveBeenCalledTimes(1))
  })

  it('falls back to the folder watch on an old host and scopes delivered events to the nested repository', async () => {
    currentStatus = serveHost(false)
    const { subscriptions, stops } = captureSubscriptions()
    const onPayload = vi.fn()
    const dispose = subscribeEditorRuntimeFileWatch(nestedTarget(), onPayload, vi.fn(), vi.fn())

    await waitFor(() => expect(subscriptions).toHaveLength(1))
    expect(watchSelectorParam(subscriptions[0])).toBe(`id:${FOLDER_SELECTOR}`)

    subscriptions[0]?.callbacks.onResponse(
      changedFrame({
        worktree: `id:${FOLDER_SELECTOR}`,
        events: [
          { kind: 'update', absolutePath: NESTED_FILE },
          { kind: 'update', absolutePath: ROOT_SIBLING_FILE },
          {
            kind: 'rename',
            absolutePath: `${NESTED_PATH}/src/b.ts`,
            oldAbsolutePath: `${NESTED_PATH}/src/a.ts`
          }
        ]
      })
    )
    expect(onPayload).toHaveBeenCalledTimes(1)
    expect(onPayload).toHaveBeenLastCalledWith({
      worktreePath: NESTED_PATH,
      events: [
        { kind: 'update', absolutePath: NESTED_FILE },
        {
          kind: 'rename',
          absolutePath: `${NESTED_PATH}/src/b.ts`,
          oldAbsolutePath: `${NESTED_PATH}/src/a.ts`
        }
      ]
    })

    subscriptions[0]?.callbacks.onResponse(
      changedFrame({
        worktree: `id:${FOLDER_SELECTOR}`,
        events: [{ kind: 'update', absolutePath: ROOT_SIBLING_FILE }]
      })
    )
    expect(onPayload).toHaveBeenCalledTimes(1)

    dispose()
    await waitFor(() => expect(stops[0]).toHaveBeenCalledTimes(1))
  })

  it('reuses the owning folder watch for a folder root-repository tab without probing nested-selector support', async () => {
    currentStatus = serveHost(true)
    const { subscriptions, stops } = captureSubscriptions()
    const onPayload = vi.fn()
    const dispose = subscribeEditorRuntimeFileWatch(rootTarget(), onPayload, vi.fn(), vi.fn())

    await waitFor(() => expect(subscriptions).toHaveLength(1))
    expect(statusCall).not.toHaveBeenCalled()
    expect(watchSelectorParam(subscriptions[0])).toBe(`id:${FOLDER_SELECTOR}`)

    subscriptions[0]?.callbacks.onResponse(
      changedFrame({
        worktree: `id:${FOLDER_SELECTOR}`,
        events: [{ kind: 'update', absolutePath: NESTED_FILE }]
      })
    )
    expect(onPayload).toHaveBeenCalledWith({
      worktreePath: FOLDER_PATH,
      events: [{ kind: 'update', absolutePath: NESTED_FILE }]
    })

    dispose()
    await waitFor(() => expect(stops[0]).toHaveBeenCalledTimes(1))
  })
})

describe('paired nested external write refreshes the edit and diff tabs', () => {
  let callMock: ReturnType<typeof vi.fn>
  let watchSubscriptions: WatchSubscription[]
  let editContent: string
  let diffOriginal: string
  let diffModified: string
  let fileReads: unknown[]
  let gitDiffs: unknown[]

  beforeEach(() => {
    clearRuntimeCompatibilityCache()
    subscribeMock.mockReset()
    watchSubscriptions = captureSubscriptions().subscriptions
    const status = serveHost(true)
    editContent = 'const value = 1\n'
    diffOriginal = 'index before\n'
    diffModified = 'working before\n'
    fileReads = []
    gitDiffs = []
    callMock = vi.fn(
      async (request: WatchSubscriptionRequest & { params?: Record<string, unknown> }) => {
        expect(request.selector).toBe(ENV_ID)
        if (request.method === 'status.get') {
          return {
            ...createCompatibleRuntimeStatusResponse('runtime-watch'),
            result: status
          }
        }
        if (request.method === 'files.read') {
          fileReads.push(request.params)
          return okFrame({
            content: editContent,
            truncated: false
          })
        }
        if (request.method === 'git.diff') {
          gitDiffs.push(request.params)
          return okFrame({
            kind: 'text',
            originalContent: diffOriginal,
            modifiedContent: diffModified,
            originalIsBinary: false,
            modifiedIsBinary: false
          })
        }
        throw new Error(`unexpected RPC ${request.method}`)
      }
    )
    vi.stubGlobal('api', {
      runtimeEnvironments: { call: callMock, subscribe: subscribeMock },
      fs: { onFsChanged: vi.fn(() => () => {}), onFileChanged: vi.fn(() => () => {}) }
    })
  })

  afterEach(() => {
    cleanup()
    clearRuntimeCompatibilityCache()
    vi.unstubAllGlobals()
    useAppStore.setState(initialAppState, true)
  })

  it('refreshes an active nested edit tab and then an active nested unstaged diff tab from one paired watch event', async () => {
    const editTab = makeOpenFile({
      id: 'nested-edit',
      filePath: NESTED_FILE,
      relativePath: 'src/a.ts',
      worktreeId: NESTED_SELECTOR,
      mode: 'edit',
      runtimeEnvironmentId: ENV_ID
    })
    const diffTab = makeOpenFile({
      id: 'nested-diff',
      filePath: NESTED_FILE,
      relativePath: 'src/a.ts',
      worktreeId: NESTED_SELECTOR,
      mode: 'diff',
      diffSource: 'unstaged',
      runtimeEnvironmentId: ENV_ID
    })
    useAppStore.setState(initialAppState, true)
    useAppStore.setState({
      folderWorkspaces: [folder('f1', 'g1', { folderPath: FOLDER_PATH, executionHostId: HOST_ID })],
      projectGroups: [group('g1', 'group', { executionHostId: HOST_ID })],
      runtimeEnvironments: [publicRuntimeEnvironment({ id: ENV_ID, name: 'Paired Host' })],
      runtimeEnvironmentCatalogHydrated: true,
      activeWorktreeId: FOLDER_SELECTOR,
      activeWorkspaceExecutionHostId: HOST_ID,
      repos: [],
      worktreesByRepo: {},
      openFiles: [editTab, diffTab],
      activeFileId: editTab.id,
      activeFileIdByWorktree: { [FOLDER_SELECTOR]: editTab.id }
    })

    const { result } = renderHook(() => {
      useEditorExternalWatch()
      const activeFile = useAppStore(
        (state) => state.openFiles.find((file) => file.id === state.activeFileId) ?? null
      )
      const openFiles = useAppStore((state) => state.openFiles)
      const editorViewMode = useAppStore((state) => state.editorViewMode)
      const gitStatusEntries = useAppStore(
        (state) => state.gitStatusByWorktree[activeFile?.worktreeId ?? '']
      )
      return useEditorPanelContentState({
        activeFile,
        isVisible: true,
        isChangesMode: false,
        openFiles,
        gitStatusEntries,
        editorViewMode
      })
    })

    await waitFor(() => {
      expect(result.current.fileContents[editTab.id]).toMatchObject({
        content: 'const value = 1\n',
        isBinary: false
      })
    })
    expect(fileReads).toEqual([
      {
        worktree: `id:${FOLDER_SELECTOR}`,
        relativePath: `${NESTED_RELATIVE}/src/a.ts`
      }
    ])

    act(() => {
      useAppStore.setState({ activeFileId: diffTab.id })
    })
    await waitFor(() => {
      expect(result.current.diffContents[diffTab.id]).toMatchObject({
        kind: 'text',
        originalContent: 'index before\n',
        modifiedContent: 'working before\n'
      })
    })
    expect(gitDiffs).toEqual([
      {
        worktree: `id:${NESTED_SELECTOR}`,
        filePath: 'src/a.ts',
        staged: false,
        compareAgainstHead: false,
        encoding: { guessFileEncoding: true },
        wakeWslDistro: true
      }
    ])

    act(() => {
      useAppStore.setState({ activeFileId: editTab.id })
    })
    await waitFor(() => expect(useAppStore.getState().activeFileId).toBe(editTab.id))

    await waitFor(() => expect(watchSubscriptions).toHaveLength(1))
    expect(watchSubscriptions[0]?.request).toMatchObject({
      selector: ENV_ID,
      method: 'files.watch',
      params: {
        worktree: `id:${NESTED_SELECTOR}`,
        batchCadence: 'interval'
      }
    })

    editContent = 'const value = 2\n'
    diffOriginal = 'index after\n'
    diffModified = 'working after\n'

    act(() => {
      watchSubscriptions[0]?.callbacks.onResponse(
        changedFrame({
          worktree: `id:${NESTED_SELECTOR}`,
          events: [{ kind: 'update', absolutePath: NESTED_FILE, isDirectory: false }]
        })
      )
    })

    await waitFor(
      () => {
        expect(result.current.fileContents[editTab.id]).toMatchObject({
          content: 'const value = 2\n'
        })
      },
      { timeout: 2_000 }
    )
    expect(result.current.diffContents[diffTab.id]).toMatchObject({ isStale: true })
    expect(fileReads).toHaveLength(2)
    expect(fileReads[1]).toEqual({
      worktree: `id:${FOLDER_SELECTOR}`,
      relativePath: `${NESTED_RELATIVE}/src/a.ts`
    })

    act(() => {
      useAppStore.setState({ activeFileId: diffTab.id })
    })
    await waitFor(
      () => {
        expect(result.current.diffContents[diffTab.id]).toMatchObject({
          kind: 'text',
          originalContent: 'index after\n',
          modifiedContent: 'working after\n'
        })
        expect(result.current.diffContents[diffTab.id]?.isStale).toBeUndefined()
      },
      { timeout: 2_000 }
    )
    expect(gitDiffs).toHaveLength(2)
    expect(gitDiffs[1]).toEqual({
      worktree: `id:${NESTED_SELECTOR}`,
      filePath: 'src/a.ts',
      staged: false,
      compareAgainstHead: false,
      encoding: { guessFileEncoding: true },
      wakeWslDistro: true
    })
    expect(
      callMock.mock.calls.filter(
        ([request]) => isWatchSubscriptionRequest(request) && request.method === 'status.get'
      )
    ).toHaveLength(1)
  })
})
