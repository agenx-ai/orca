// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { getDiskBaselineSignature } from '../../../../../shared/file-write/disk-baseline-signature'
import { FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY } from '../../../../../shared/file-access/files-runtime-capabilities'
import {
  FILE_WRITE_DISK_PRECONDITION_RUNTIME_CAPABILITY,
  FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY
} from '../../../../../shared/file-write/file-write-disk-precondition'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  createEditorStore,
  stubEditorWindowWithDisk
} from './editor-autosave-controller-test-fixture'
import { attachEditorAutosaveController } from './editor-autosave-controller'
import { __clearSelfWriteRegistryForTests } from '../external-changes/editor-self-write-registry'
import { OrcaRuntimeService } from '../../../../../main/runtime/orca-runtime'
import { RpcDispatcher } from '../../../../../main/runtime/rpc/dispatcher'
import { FILE_MUTATION_METHODS } from '../../../../../main/runtime/rpc/methods/files/files-mutation-methods'
import { withDurableRuntimeStore } from '../../../../../main/runtime/construction/test-context/runtime-durable-store-fixture'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeRpcCallModule>()),
  callRuntimeRpc: vi.fn()
}))

const ENV_ID = 'env-nested-autosave'
const HOST_ID = toRuntimeExecutionHostId(ENV_ID)
const FOLDER_WORKTREE = 'folder:f1'
const NESTED_RELATIVE = 'libs/core'
const NESTED_WORKTREE = createFolderNestedGitSelector(FOLDER_WORKTREE, NESTED_RELATIVE)
const INITIAL = 'const x=1\n'
const FORMATTED = 'const x = 1\n'

function seedStore(folderPath: string) {
  const store = createEditorStore()
  store.setState({
    settings: {
      ...store.getState().settings!,
      editorAutoSave: true,
      editorAutoSaveDelayMs: 50,
      editorFormatOnSave: true
    },
    folderWorkspaces: [
      folder('f1', 'g1', { folderPath, executionHostId: HOST_ID, connectionId: null })
    ],
    projectGroups: [group('g1', 'group', { executionHostId: HOST_ID, connectionId: null })],
    runtimeEnvironments: [publicRuntimeEnvironment({ id: ENV_ID, name: 'Paired Host' })],
    runtimeEnvironmentCatalogHydrated: true,
    activeWorktreeId: FOLDER_WORKTREE,
    activeWorkspaceExecutionHostId: HOST_ID,
    repos: [],
    worktreesByRepo: {},
    openFiles: []
  })
  store.getState().openFile({
    filePath: `${folderPath}/${NESTED_RELATIVE}/src/a.ts`,
    relativePath: 'src/a.ts',
    worktreeId: NESTED_WORKTREE,
    language: 'typescript',
    mode: 'edit',
    runtimeEnvironmentId: ENV_ID
  })
  return store
}

function createPairedFileHost(folderPath: string, formatterCommand: string) {
  const folderRow = folder('f1', 'g1', {
    folderPath,
    connectionId: null,
    executionHostId: 'local'
  })
  const groupRow = group('g1', 'group', {
    parentPath: folderPath,
    connectionId: null,
    executionHostId: 'local'
  })
  const folderRepo = {
    id: 'folder-anchor-repo',
    path: folderPath,
    displayName: 'folder',
    badgeColor: 'gray',
    addedAt: 1,
    kind: 'folder' as const,
    connectionId: null,
    executionHostId: 'local' as const,
    editorFormatter: { command: formatterCommand, include: ['**/*.ts'] }
  }
  const store = withDurableRuntimeStore({
    getRepos: () => [folderRepo],
    getRepo: () => undefined,
    getFolderWorkspaces: () => [folderRow],
    getProjectGroups: () => [groupRow],
    getProjects: () => [],
    getAllWorktreeMeta: () => ({}),
    getWorktreeMeta: () => undefined,
    setWorktreeMeta: (_target: unknown, meta: object) => meta,
    getSettings: () => ({}),
    flushOrThrow: () => {}
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake implements every runtime-store accessor used by file mutation dispatch; OrcaRuntimeService requires the full Store type.
  const runtime = new OrcaRuntimeService(store as never)
  return new RpcDispatcher({ runtime, methods: FILE_MUTATION_METHODS })
}

describe('paired nested file autosave writes formatted bytes without a manual save', () => {
  let tempRoot: string | undefined

  beforeEach(() => {
    vi.mocked(callRuntimeRpc).mockReset()
    __clearSelfWriteRegistryForTests()
  })

  afterEach(() => {
    if (tempRoot) {
      rmSync(tempRoot, { recursive: true, force: true })
      tempRoot = undefined
    }
    vi.unstubAllGlobals()
    __clearSelfWriteRegistryForTests()
  })

  it('writes the formatted text to the paired host without a manual save', async () => {
    tempRoot = realpathSync(mkdtempSync(join(tmpdir(), 'orca-nested-autosave-')))
    const filePath = join(tempRoot, NESTED_RELATIVE, 'src', 'a.ts')
    mkdirSync(join(tempRoot, NESTED_RELATIVE, 'src'), { recursive: true })
    writeFileSync(filePath, INITIAL)
    const formatterScript = join(tempRoot, 'formatter.mjs')
    writeFileSync(
      formatterScript,
      "let input = ''\nprocess.stdin.setEncoding('utf8')\nprocess.stdin.on('data', (chunk) => { input += chunk })\nprocess.stdin.on('end', () => { process.stdout.write(input.replace('const x=1', 'const x = 1')) })\n"
    )

    const dispatcher = createPairedFileHost(tempRoot, `node "${formatterScript}"`)
    const disk = stubEditorWindowWithDisk()
    const store = seedStore(tempRoot)
    const file = store.getState().openFiles[0]
    if (!file) {
      throw new Error('Expected the nested file to open')
    }
    expect(file.filePath).toBe(filePath)
    expect(file.operationProvenance?.generation.route).toMatchObject({
      executionHostId: HOST_ID,
      runtimeEnvironmentId: ENV_ID
    })
    store.getState().setLastKnownDiskSignature(file.id, getDiskBaselineSignature(INITIAL))

    const rpcCalls: { target: unknown; method: string; params: unknown }[] = []
    vi.mocked(callRuntimeRpc).mockImplementation(
      async (target: unknown, method: string, params: unknown) => {
        rpcCalls.push({ target, method, params })
        if (method === 'status.get') {
          return {
            runtimeId: 'runtime-nested-autosave',
            capabilities: [
              FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY,
              FILE_WRITE_DISK_PRECONDITION_RUNTIME_CAPABILITY,
              FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY
            ]
          }
        }
        if (method === 'files.formatText') {
          expect(target).toEqual({ kind: 'environment', environmentId: ENV_ID })
          expect(params).toMatchObject({
            worktree: `id:${FOLDER_WORKTREE}`,
            relativePath: `${NESTED_RELATIVE}/src/a.ts`,
            content: INITIAL
          })
        }
        if (
          method === 'files.formatText' ||
          method === 'files.writeIfUnchanged' ||
          method === 'files.write'
        ) {
          const response = await dispatcher.dispatch({
            id: `rpc-${rpcCalls.length}`,
            authToken: 'tok',
            method,
            params
          })
          if (!response.ok) {
            throw new Error(response.error.message)
          }
          return response.result
        }
        throw new Error(`unexpected RPC ${method}`)
      }
    )

    const cleanup = attachEditorAutosaveController(store)
    try {
      // No manual save event is dispatched: only a draft edit arms autosave.
      store.getState().setEditorDraft(file.id, INITIAL)
      store.getState().markFileDirty(file.id, true)
      expect(readFileSync(filePath, 'utf8')).toBe(INITIAL)

      await vi.waitFor(
        () => {
          expect(readFileSync(filePath, 'utf8')).toBe(FORMATTED)
        },
        { timeout: 5_000 }
      )
      await vi.waitFor(
        () => {
          expect(store.getState().openFiles[0]).toMatchObject({
            id: file.id,
            isDirty: false,
            lastKnownDiskSignature: getDiskBaselineSignature(FORMATTED)
          })
          expect(store.getState().editorDrafts[file.id]).toBeUndefined()
        },
        { timeout: 5_000 }
      )

      expect(rpcCalls.filter((call) => call.method === 'files.formatText')).toHaveLength(1)
      const writes = rpcCalls.filter(
        (call) => call.method === 'files.writeIfUnchanged' || call.method === 'files.write'
      )
      expect(writes).toEqual([
        {
          target: { kind: 'environment', environmentId: ENV_ID },
          method: 'files.writeIfUnchanged',
          params: expect.objectContaining({
            worktree: `id:${FOLDER_WORKTREE}`,
            relativePath: `${NESTED_RELATIVE}/src/a.ts`,
            content: FORMATTED,
            expectedExecutionHostId: 'local'
          })
        }
      ])
      expect(disk.fs.writeFile).not.toHaveBeenCalled()
    } finally {
      cleanup()
    }
  })
})
