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
import { workingFileOwner } from '../panel/editor-working-file-owner'
import type { DiffContent } from './editor-panel-content-types'
import { useEditorPanelDiffContentLoader } from './useEditorPanelDiffContentLoader'

const callRuntimeRpc = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeRpcCallModule>()),
  callRuntimeRpc
}))

const ENV_ID = 'env-nested-recompare'
const HOST_ID = toRuntimeExecutionHostId(ENV_ID)
const FOLDER_SELECTOR = 'folder:f1'
const NESTED_RELATIVE = 'libs/core'
const NESTED_WORKTREE = createFolderNestedGitSelector(FOLDER_SELECTOR, NESTED_RELATIVE)
const FOLDER_PATH = '/work/folder'
const RELATIVE_PATH = 'src/sample.ts'
const FILE_PATH = `${FOLDER_PATH}/${NESTED_RELATIVE}/${RELATIVE_PATH}`
const initialAppState = useAppStore.getInitialState()
const initialScmState = useScmViewStore.getInitialState()

function seedFolder(): void {
  useAppStore.setState(initialAppState, true)
  useAppStore.setState({
    folderWorkspaces: [folder('f1', 'g1', { folderPath: FOLDER_PATH, executionHostId: HOST_ID })],
    projectGroups: [group('g1', 'group', { executionHostId: HOST_ID })],
    runtimeEnvironments: [publicRuntimeEnvironment({ id: ENV_ID, name: 'Paired Host' })],
    runtimeEnvironmentCatalogHydrated: true,
    repos: [],
    worktreesByRepo: {},
    activeWorktreeId: FOLDER_SELECTOR,
    activeWorkspaceExecutionHostId: HOST_ID,
    openFiles: [],
    activeFileId: null
  })
  useScmViewStore.setState(initialScmState, true)
}

beforeEach(() => {
  callRuntimeRpc.mockReset()
  seedFolder()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useAppStore.setState(initialAppState, true)
  useScmViewStore.setState(initialScmState, true)
})

describe('nested file diff re-compares under the nested repository identity', () => {
  it('keeps the folder-owned edit tab while re-reading the same file diff through its nested selector and repo-relative path', async () => {
    const store = useAppStore.getState()
    const editorOwner = workingFileOwner({
      worktreeId: NESTED_WORKTREE,
      relativePath: RELATIVE_PATH
    })
    expect(editorOwner).toEqual({
      worktreeId: FOLDER_SELECTOR,
      relativePath: `${NESTED_RELATIVE}/${RELATIVE_PATH}`
    })

    store.openFile(
      {
        filePath: FILE_PATH,
        ...editorOwner,
        runtimeEnvironmentId: ENV_ID,
        language: 'typescript',
        mode: 'edit'
      },
      { placementWorkspaceId: FOLDER_SELECTOR }
    )
    store.openDiff(NESTED_WORKTREE, FILE_PATH, RELATIVE_PATH, 'typescript', false, {
      placementWorkspaceId: FOLDER_SELECTOR
    })
    const opened = useAppStore.getState().openFiles
    const editTab = opened.find((file) => file.mode === 'edit')
    const diffTab = opened.find((file) => file.mode === 'diff')
    if (!editTab || !diffTab) {
      throw new Error('expected both the edit and diff tabs')
    }
    expect(editTab).toMatchObject({
      worktreeId: FOLDER_SELECTOR,
      relativePath: `${NESTED_RELATIVE}/${RELATIVE_PATH}`
    })
    expect(diffTab).toMatchObject({
      worktreeId: NESTED_WORKTREE,
      relativePath: RELATIVE_PATH
    })
    expect(diffTab.id).not.toBe(editTab.id)
    expect(diffTab.operationProvenance?.generation.route).toMatchObject({
      executionHostId: HOST_ID,
      runtimeEnvironmentId: ENV_ID
    })

    callRuntimeRpc.mockImplementation(async (target: unknown, method: string, params: unknown) => {
      expect(target).toEqual({ kind: 'environment', environmentId: ENV_ID })
      expect(method).toBe('git.diff')
      expect(params).toMatchObject({
        worktree: `id:${NESTED_WORKTREE}`,
        filePath: RELATIVE_PATH,
        staged: false,
        compareAgainstHead: false
      })
      return {
        kind: 'text',
        originalContent: 'nested index\n',
        modifiedContent: 'nested working\n',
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
      await result.current(diffTab)
    })

    expect(callRuntimeRpc).toHaveBeenCalledTimes(1)
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: ENV_ID },
      'git.diff',
      expect.objectContaining({
        worktree: `id:${NESTED_WORKTREE}`,
        filePath: RELATIVE_PATH
      }),
      expect.objectContaining({ timeoutMs: 15_000 })
    )
    expect(contents[diffTab.id]).toMatchObject({
      kind: 'text',
      originalContent: 'nested index\n',
      modifiedContent: 'nested working\n'
    })
    expect(contents[editTab.id]).toBeUndefined()
    const liveEditTab = useAppStore.getState().openFiles.find((file) => file.id === editTab.id)
    expect(liveEditTab).toMatchObject({
      worktreeId: FOLDER_SELECTOR,
      relativePath: `${NESTED_RELATIVE}/${RELATIVE_PATH}`
    })
  })
})
