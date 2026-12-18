// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FolderNestedRepoScanResult } from '../../../../../shared/folder-workspaces/folder-nested-git'
import type { RuntimeStatus } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type * as FolderReposClient from '@/runtime/source-control/folder-repos/folder-repos-client'
import type * as ScmRepoStatusRead from '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read'
import type * as RuntimeCompatibilityProbe from '@/runtime/rpc/compatibility/runtime-compatibility-probe'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import {
  FOLDER_REPOS_RUNTIME_CAPABILITY,
  FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  createFolderNestedGitSelector,
  folderNestedRepoPath
} from '../../../../../shared/folder-workspaces/folder-nested-git'

const client = vi.hoisted(() => ({
  getFolderReposSettings: vi.fn(),
  scanFolderNestedRepos: vi.fn()
}))
const mocks = vi.hoisted(() => ({
  readScmRepoStatus: vi.fn(),
  getRuntimeEnvironmentStatus: vi.fn()
}))

vi.mock('@/runtime/source-control/folder-repos/folder-repos-client', async (importOriginal) => ({
  ...(await importOriginal<typeof FolderReposClient>()),
  ...client
}))
vi.mock(
  '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read',
  async (importOriginal) => {
    const actual = await importOriginal<typeof ScmRepoStatusRead>()
    return { ...actual, readScmRepoStatus: mocks.readScmRepoStatus }
  }
)
vi.mock('@/runtime/rpc/compatibility/runtime-compatibility-probe', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeCompatibilityProbe>()
  return { ...actual, getRuntimeEnvironmentStatus: mocks.getRuntimeEnvironmentStatus }
})

const ENV_ID = 'env-folder-nested'
const HOST_ID: ExecutionHostId = toRuntimeExecutionHostId(ENV_ID)
const FOLDER_ID = 'f1'
const FOLDER_WORKTREE = `folder:${FOLDER_ID}`
const FOLDER_PATH = '/orca-test-cold-folder-nested'
const NESTED_RELATIVE = 'apps/web'
const NESTED_WORKTREE = createFolderNestedGitSelector(FOLDER_WORKTREE, NESTED_RELATIVE)
const NESTED_PATH = folderNestedRepoPath(FOLDER_PATH, NESTED_RELATIVE)
const NESTED_FILE_RELATIVE = 'src/app.ts'
const NESTED_FILE_PATH = `${NESTED_PATH}/${NESTED_FILE_RELATIVE}`
const SECOND_FILE_RELATIVE = 'src/other.ts'
const SECOND_FILE_PATH = `${NESTED_PATH}/${SECOND_FILE_RELATIVE}`

let status: RuntimeStatus = runtimeStatus([])

function runtimeStatus(capabilities: RuntimeStatus['capabilities']): RuntimeStatus {
  return {
    runtimeId: `runtime-${ENV_ID}`,
    rendererGraphEpoch: 1,
    graphStatus: 'ready',
    authoritativeWindowId: 0,
    liveTabCount: 0,
    liveLeafCount: 0,
    capabilities
  }
}

function scanResult(): FolderNestedRepoScanResult {
  return {
    folderPath: FOLDER_PATH,
    repos: [
      {
        relativePath: NESTED_RELATIVE,
        displayName: 'web',
        depth: 1,
        branch: 'main'
      }
    ],
    truncated: false,
    timedOut: false,
    stopped: false,
    durationMs: 1,
    maxDepth: 5,
    maxRepos: 100,
    settingsFingerprint: 'fp-1',
    settingsError: false,
    autorefresh: true,
    autofetch: false,
    autofetchPeriod: 180
  }
}

async function loadIsolatedModules() {
  const [
    { useAppStore },
    { useScmViewStore },
    { clearRuntimeCompatibilityCache, compatibilityEntry, runtimeCompatibilityChecks },
    { folderReposRootKey, peekFolderRepos },
    { EditorEditGitActions }
  ] = await Promise.all([
    import('@/store/index'),
    import('@/lib/source-control/scm-view/scm-view-store'),
    import('@/runtime/rpc/compatibility/runtime-compatibility-cache'),
    import('@/components/right-sidebar/source-control/folder/folder-repos-cache'),
    import('../revision-history/EditorRevisionNavigation')
  ])
  return {
    useAppStore,
    useScmViewStore,
    clearRuntimeCompatibilityCache,
    compatibilityEntry,
    runtimeCompatibilityChecks,
    folderReposRootKey,
    peekFolderRepos,
    EditorEditGitActions
  }
}

type IsolatedModules = Awaited<ReturnType<typeof loadIsolatedModules>>

let activeModules: IsolatedModules | null = null

function seedFolderProject(modules: IsolatedModules): {
  firstFile: OpenFile
  secondFile: OpenFile
} {
  const capabilities: RuntimeStatus['capabilities'] = [
    FOLDER_REPOS_RUNTIME_CAPABILITY,
    FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
  ]
  status = runtimeStatus(capabilities)
  modules.runtimeCompatibilityChecks.set(ENV_ID, modules.compatibilityEntry(status))
  mocks.getRuntimeEnvironmentStatus.mockResolvedValue(status)
  modules.useAppStore.setState({
    folderWorkspaces: [
      folder(FOLDER_ID, 'g1', {
        folderPath: FOLDER_PATH,
        executionHostId: HOST_ID
      })
    ],
    projectGroups: [group('g1', 'group', { executionHostId: HOST_ID })],
    activeWorktreeId: FOLDER_WORKTREE,
    activeWorkspaceExecutionHostId: HOST_ID,
    runtimeEnvironments: [publicRuntimeEnvironment({ id: ENV_ID, name: 'Folder Host' })],
    runtimeEnvironmentCatalogHydrated: true,
    gitStatusByWorktree: {
      [NESTED_WORKTREE]: [
        {
          path: NESTED_FILE_RELATIVE,
          status: 'modified',
          area: 'unstaged'
        },
        {
          path: SECOND_FILE_RELATIVE,
          status: 'modified',
          area: 'unstaged'
        }
      ]
    },
    gitStatusHugeByWorktree: {}
  })
  return {
    firstFile: {
      id: 'file-folder-nested-1',
      filePath: NESTED_FILE_PATH,
      relativePath: `${NESTED_RELATIVE}/${NESTED_FILE_RELATIVE}`,
      worktreeId: FOLDER_WORKTREE,
      language: 'typescript',
      mode: 'edit',
      isDirty: false,
      runtimeEnvironmentId: ENV_ID
    },
    secondFile: {
      id: 'file-folder-nested-2',
      filePath: SECOND_FILE_PATH,
      relativePath: `${NESTED_RELATIVE}/${SECOND_FILE_RELATIVE}`,
      worktreeId: FOLDER_WORKTREE,
      language: 'typescript',
      mode: 'edit',
      isDirty: false,
      runtimeEnvironmentId: ENV_ID
    }
  }
}

beforeEach(async () => {
  vi.resetModules()
  client.getFolderReposSettings.mockReset()
  client.scanFolderNestedRepos.mockReset()
  mocks.readScmRepoStatus.mockReset()
  mocks.getRuntimeEnvironmentStatus.mockReset()
  mocks.readScmRepoStatus.mockResolvedValue(undefined)
  client.getFolderReposSettings.mockResolvedValue({
    fingerprint: 'fp-1',
    folderPath: FOLDER_PATH
  })
  client.scanFolderNestedRepos.mockResolvedValue(scanResult())
  activeModules = await loadIsolatedModules()
})

afterEach(() => {
  cleanup()
  if (activeModules) {
    activeModules.useAppStore.setState(activeModules.useAppStore.getInitialState(), true)
    activeModules.useScmViewStore.setState(activeModules.useScmViewStore.getInitialState(), true)
    activeModules.clearRuntimeCompatibilityCache()
    activeModules = null
  }
  vi.resetModules()
  vi.clearAllMocks()
})

describe('Open Changes in a folder project with Source Control closed', () => {
  it('resolves the nested repo on demand from a cold cache, writes the folder-repos cache, and reuses it for a second file without rescanning', async () => {
    const modules = activeModules
    if (!modules) {
      throw new Error('expected isolated modules')
    }
    const {
      useAppStore,
      useScmViewStore,
      folderReposRootKey,
      peekFolderRepos,
      EditorEditGitActions
    } = modules
    const { firstFile, secondFile } = seedFolderProject(modules)
    expect(useScmViewStore.getState().scopeKey).toBeNull()
    expect(useScmViewStore.getState().repos).toEqual([])
    const rootKey = folderReposRootKey(HOST_ID, FOLDER_PATH, true)
    expect(peekFolderRepos(rootKey)).toBeUndefined()

    const firstRender = render(
      <EditorEditGitActions file={firstFile} viewStateId="view-1" sourceView={false} />
    )
    const openChanges = await screen.findByRole('button', { name: 'Open Changes' })
    await waitFor(() => {
      expect(mocks.readScmRepoStatus).toHaveBeenCalled()
    })

    expect(client.getFolderReposSettings).toHaveBeenCalledTimes(1)
    expect(client.getFolderReposSettings).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: ENV_ID },
      FOLDER_WORKTREE,
      expect.objectContaining({ timeoutMs: expect.any(Number) })
    )
    expect(client.scanFolderNestedRepos).toHaveBeenCalledTimes(1)
    expect(client.scanFolderNestedRepos).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: ENV_ID },
      FOLDER_WORKTREE,
      expect.objectContaining({ includeRootRepo: true }),
      undefined,
      expect.anything()
    )
    expect(peekFolderRepos(rootKey)?.result).toMatchObject({
      folderPath: FOLDER_PATH,
      repos: [
        expect.objectContaining({
          relativePath: NESTED_RELATIVE,
          displayName: 'web'
        })
      ]
    })
    expect(mocks.readScmRepoStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        worktreeId: NESTED_WORKTREE,
        worktreePath: NESTED_PATH,
        connectionId: null,
        executionHostId: HOST_ID,
        gitCopy: expect.objectContaining({
          worktreeId: NESTED_WORKTREE,
          hostId: HOST_ID,
          transport: { kind: 'environment', environmentId: ENV_ID }
        })
      }),
      { admissionTier: 'status' }
    )

    await act(async () => {
      fireEvent.click(openChanges)
    })
    const diffFile = useAppStore
      .getState()
      .openFiles.find(
        (entry) => entry.mode === 'diff' && entry.relativePath === NESTED_FILE_RELATIVE
      )
    expect(diffFile).toMatchObject({
      filePath: NESTED_FILE_PATH,
      relativePath: NESTED_FILE_RELATIVE,
      worktreeId: NESTED_WORKTREE,
      mode: 'diff',
      diffSource: 'unstaged',
      runtimeEnvironmentId: ENV_ID,
      isDirty: false
    })
    expect(diffFile?.operationProvenance?.generation.route).toMatchObject({
      executionHostId: HOST_ID,
      runtimeEnvironmentId: ENV_ID
    })
    expect(diffFile?.id).toContain(encodeURIComponent(NESTED_WORKTREE))
    expect(diffFile?.id).toContain(':unstaged:')
    expect(diffFile?.branchOldPath).toBeUndefined()

    firstRender.unmount()

    render(<EditorEditGitActions file={secondFile} viewStateId="view-2" sourceView={false} />)
    const secondOpenChanges = await screen.findByRole('button', { name: 'Open Changes' })
    expect(client.scanFolderNestedRepos).toHaveBeenCalledTimes(1)
    expect(client.getFolderReposSettings).toHaveBeenCalledTimes(1)

    await act(async () => {
      fireEvent.click(secondOpenChanges)
    })
    const secondDiffFile = useAppStore
      .getState()
      .openFiles.find(
        (entry) => entry.mode === 'diff' && entry.relativePath === SECOND_FILE_RELATIVE
      )
    expect(secondDiffFile).toMatchObject({
      filePath: SECOND_FILE_PATH,
      relativePath: SECOND_FILE_RELATIVE,
      worktreeId: NESTED_WORKTREE,
      mode: 'diff',
      diffSource: 'unstaged',
      runtimeEnvironmentId: ENV_ID,
      isDirty: false
    })
    expect(client.scanFolderNestedRepos).toHaveBeenCalledTimes(1)
  })
})
