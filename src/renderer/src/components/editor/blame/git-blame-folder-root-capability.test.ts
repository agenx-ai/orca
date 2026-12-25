import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FolderNestedRepoScanResult } from '../../../../../shared/folder-workspaces/folder-nested-git'
import type * as FolderReposClient from '@/runtime/source-control/folder-repos/folder-repos-client'
import type * as RuntimeCapabilityProof from '@/runtime/rpc/compatibility/runtime-capability-proof'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { useAppStore } from '@/store/index'
import {
  FOLDER_REPOS_RUNTIME_CAPABILITY,
  FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  createFolderNestedGitSelector,
  FOLDER_ROOT_REPO_PATH,
  folderNestedRepoPath
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import { toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { loadUnpublishedFolderBlameTarget } from './git-blame-target'

const client = vi.hoisted(() => ({
  getFolderReposSettings: vi.fn(),
  scanFolderNestedRepos: vi.fn()
}))
const capabilities = vi.hoisted((): { current: string[] } => ({ current: [] }))

vi.mock('@/runtime/source-control/folder-repos/folder-repos-client', async (importOriginal) => ({
  ...(await importOriginal<typeof FolderReposClient>()),
  ...client
}))
vi.mock('@/runtime/rpc/compatibility/runtime-capability-proof', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeCapabilityProof>()),
  runtimeEnvironmentSupportsCapability: async (_environmentId: string, capability: string) =>
    capabilities.current.includes(capability)
}))

const ENV_ID = 'env-folder-root-capability'
const HOST_ID = toRuntimeExecutionHostId(ENV_ID)
const FOLDER_ID = 'f1'
const FOLDER_WORKTREE = `folder:${FOLDER_ID}`
const FOLDER_PATH = '/orca-test-folder-root'
const NESTED_RELATIVE = 'apps/web'

function scanResult(includeRootRepo: boolean): FolderNestedRepoScanResult {
  return {
    folderPath: FOLDER_PATH,
    repos: [
      ...(includeRootRepo
        ? [
            {
              relativePath: FOLDER_ROOT_REPO_PATH,
              displayName: 'root',
              depth: 0,
              branch: 'main'
            }
          ]
        : []),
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

function fileAt(relativePath: string) {
  return makeOpenFile({
    id: `file-${relativePath}`,
    worktreeId: FOLDER_WORKTREE,
    filePath: `${FOLDER_PATH}/${relativePath}`,
    relativePath,
    runtimeEnvironmentId: ENV_ID,
    mode: 'edit'
  })
}

beforeEach(() => {
  client.getFolderReposSettings.mockReset()
  client.scanFolderNestedRepos.mockReset()
  client.getFolderReposSettings.mockResolvedValue({
    fingerprint: 'fp-1',
    folderPath: FOLDER_PATH
  })
  client.scanFolderNestedRepos.mockImplementation(
    async (_target: unknown, _folderWorktree: string, options?: { includeRootRepo?: boolean }) =>
      scanResult(options?.includeRootRepo === true)
  )
  capabilities.current = [FOLDER_REPOS_RUNTIME_CAPABILITY]
  useAppStore.setState({
    folderWorkspaces: [
      folder(FOLDER_ID, 'g1', {
        folderPath: FOLDER_PATH,
        executionHostId: HOST_ID
      })
    ],
    projectGroups: [group('g1', 'group', { executionHostId: HOST_ID })],
    repos: [],
    worktreesByRepo: {},
    activeWorktreeId: FOLDER_WORKTREE,
    activeWorkspaceExecutionHostId: HOST_ID
  })
})

describe('folder root repository capability for blame targets', () => {
  it('scans with includeRootRepo false when the host lacks folder.repos.root.v1, matching nested files but not root files', async () => {
    const nestedTarget = await loadUnpublishedFolderBlameTarget(
      useAppStore.getState(),
      fileAt(`${NESTED_RELATIVE}/src/app.ts`)
    )
    expect(nestedTarget).toEqual({
      git: {
        target: { kind: 'environment', environmentId: ENV_ID },
        worktreeId: createFolderNestedGitSelector(FOLDER_WORKTREE, NESTED_RELATIVE),
        worktreePath: folderNestedRepoPath(FOLDER_PATH, NESTED_RELATIVE)
      },
      relativePath: 'src/app.ts'
    })
    const rootTarget = await loadUnpublishedFolderBlameTarget(
      useAppStore.getState(),
      fileAt('root.ts')
    )
    expect(rootTarget).toBeNull()
    expect(client.scanFolderNestedRepos).toHaveBeenCalledTimes(1)
    expect(client.scanFolderNestedRepos).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: ENV_ID },
      FOLDER_WORKTREE,
      expect.objectContaining({ includeRootRepo: false }),
      undefined,
      expect.anything()
    )
  })

  it('scans with includeRootRepo true when the host supports folder.repos.root.v1 and matches both root and nested repositories', async () => {
    capabilities.current = [FOLDER_REPOS_RUNTIME_CAPABILITY, FOLDER_ROOT_REPO_RUNTIME_CAPABILITY]
    const rootTarget = await loadUnpublishedFolderBlameTarget(
      useAppStore.getState(),
      fileAt('root.ts')
    )
    const nestedTarget = await loadUnpublishedFolderBlameTarget(
      useAppStore.getState(),
      fileAt(`${NESTED_RELATIVE}/src/app.ts`)
    )
    expect(rootTarget).toEqual({
      git: {
        target: { kind: 'environment', environmentId: ENV_ID },
        worktreeId: createFolderNestedGitSelector(FOLDER_WORKTREE, FOLDER_ROOT_REPO_PATH),
        worktreePath: FOLDER_PATH
      },
      relativePath: 'root.ts'
    })
    expect(nestedTarget).toEqual({
      git: {
        target: { kind: 'environment', environmentId: ENV_ID },
        worktreeId: createFolderNestedGitSelector(FOLDER_WORKTREE, NESTED_RELATIVE),
        worktreePath: folderNestedRepoPath(FOLDER_PATH, NESTED_RELATIVE)
      },
      relativePath: 'src/app.ts'
    })
    expect(client.scanFolderNestedRepos).toHaveBeenCalledTimes(1)
    expect(client.scanFolderNestedRepos).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: ENV_ID },
      FOLDER_WORKTREE,
      expect.objectContaining({ includeRootRepo: true }),
      undefined,
      expect.anything()
    )
  })
})
