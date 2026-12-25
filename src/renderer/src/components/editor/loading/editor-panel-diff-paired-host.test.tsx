// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { useAppStore } from '@/store/index'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import type { DiffContent } from './editor-panel-content-types'
import { useEditorPanelDiffContentLoader } from './useEditorPanelDiffContentLoader'

const callRuntimeRpc = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeRpcCallModule>()),
  callRuntimeRpc
}))

const ENV_A = 'env-paired-a'
const ENV_B = 'env-paired-b'
const HOST_A = toRuntimeExecutionHostId(ENV_A)
const HOST_B = toRuntimeExecutionHostId(ENV_B)
const FOLDER_SELECTOR = 'folder:f1'
const NESTED_RELATIVE = 'libs/core'
const NESTED_WORKTREE = createFolderNestedGitSelector(FOLDER_SELECTOR, NESTED_RELATIVE)
const FOLDER_PATH_A = '/work/host-a/folder'
const FOLDER_PATH_B = '/work/host-b/folder'
const RELATIVE_PATH = 'src/sample.ts'
const initialAppState = useAppStore.getInitialState()
const initialScmState = useScmViewStore.getInitialState()

function seedPairedFolders(): void {
  useAppStore.setState(initialAppState, true)
  useAppStore.setState({
    folderWorkspaces: [
      folder('f1', 'g1', { folderPath: FOLDER_PATH_A, executionHostId: HOST_A }),
      folder('f1', 'g1', { folderPath: FOLDER_PATH_B, executionHostId: HOST_B })
    ],
    projectGroups: [
      group('g1', 'group', { executionHostId: HOST_A }),
      group('g1', 'group', { executionHostId: HOST_B })
    ],
    runtimeEnvironments: [
      publicRuntimeEnvironment({ id: ENV_A, name: 'Host A' }),
      publicRuntimeEnvironment({ id: ENV_B, name: 'Host B' })
    ],
    runtimeEnvironmentCatalogHydrated: true,
    repos: [],
    worktreesByRepo: {},
    activeWorktreeId: FOLDER_SELECTOR,
    activeWorkspaceExecutionHostId: HOST_A,
    openFiles: [],
    activeFileId: null
  })
  useScmViewStore.setState(initialScmState, true)
}

beforeEach(() => {
  callRuntimeRpc.mockReset()
  seedPairedFolders()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useAppStore.setState(initialAppState, true)
  useScmViewStore.setState(initialScmState, true)
})

describe('paired-host nested diff keeps reading its original repository', () => {
  it('keeps reading the nested selector from the original host after the active host switches to a twin with the same folder and file selector', async () => {
    const store = useAppStore.getState()
    store.openDiff(
      NESTED_WORKTREE,
      `${FOLDER_PATH_A}/${NESTED_RELATIVE}/${RELATIVE_PATH}`,
      RELATIVE_PATH,
      'typescript',
      false
    )
    const diffA = useAppStore.getState().openFiles.find((file) => file.mode === 'diff')
    if (!diffA) {
      throw new Error('expected the host A diff tab')
    }
    expect(diffA.operationProvenance?.generation.route).toMatchObject({
      executionHostId: HOST_A,
      runtimeEnvironmentId: ENV_A
    })

    useAppStore.setState({ activeWorkspaceExecutionHostId: HOST_B })
    expect(useAppStore.getState().activeWorkspaceExecutionHostId).toBe(HOST_B)

    callRuntimeRpc.mockImplementation(async (target: unknown, method: string, params: unknown) => {
      expect(target).toEqual({ kind: 'environment', environmentId: ENV_A })
      expect(method).toBe('git.diff')
      expect(params).toMatchObject({
        worktree: `id:${NESTED_WORKTREE}`,
        filePath: RELATIVE_PATH,
        staged: false,
        compareAgainstHead: false
      })
      return {
        kind: 'text',
        originalContent: 'host-a index\n',
        modifiedContent: 'host-a working\n',
        originalIsBinary: false,
        modifiedIsBinary: false
      }
    })
    let contents: Record<string, DiffContent> = {}
    const { result } = renderHook(() =>
      useEditorPanelDiffContentLoader({
        diffReadGenerationCounterRef: { current: 0 },
        diffReadGenerationRef: { current: {} },
        outstandingDiffReadsRef: { current: {} },
        setDiffContents: (update) => {
          contents = typeof update === 'function' ? update(contents) : update
        }
      })
    )

    await act(async () => {
      await result.current(diffA)
    })

    expect(callRuntimeRpc).toHaveBeenCalledTimes(1)
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: ENV_A },
      'git.diff',
      expect.objectContaining({
        worktree: `id:${NESTED_WORKTREE}`,
        filePath: RELATIVE_PATH
      }),
      expect.objectContaining({ timeoutMs: 15_000 })
    )
    expect(contents[diffA.id]).toMatchObject({
      kind: 'text',
      originalContent: 'host-a index\n',
      modifiedContent: 'host-a working\n'
    })
  })
})
