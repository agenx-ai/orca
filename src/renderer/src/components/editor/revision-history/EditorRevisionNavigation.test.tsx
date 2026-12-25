// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeStatus } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type * as RuntimeGitStatusClient from '@/runtime/source-control/git/runtime-git-status-client'
import type * as RuntimeGitBlameClient from '@/runtime/source-control/git/runtime-git-blame-client'
import type * as RuntimeCompatibilityProbe from '@/runtime/rpc/compatibility/runtime-compatibility-probe'
import type {
  GitHistoryItem,
  GitHistoryOptions,
  GitHistoryResult
} from '../../../../../shared/git/history/git-history-types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import {
  GIT_BLAME_REVISION_RUNTIME_CAPABILITY,
  GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY,
  GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY,
  GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { GIT_BLAME_CAPABILITY } from '../../../../../shared/source-control/runtime/git-graph-capabilities'

const mocks = vi.hoisted(() => ({
  getRuntimeGitHistory: vi.fn(),
  getRuntimeGitBlame: vi.fn(),
  getRuntimeEnvironmentStatus: vi.fn()
}))

vi.mock('@/runtime/source-control/git/runtime-git-status-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeGitStatusClient>()
  return { ...actual, getRuntimeGitHistory: mocks.getRuntimeGitHistory }
})
vi.mock('@/runtime/source-control/git/runtime-git-blame-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeGitBlameClient>()
  return { ...actual, getRuntimeGitBlame: mocks.getRuntimeGitBlame }
})
vi.mock('@/runtime/rpc/compatibility/runtime-compatibility-probe', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeCompatibilityProbe>()
  return { ...actual, getRuntimeEnvironmentStatus: mocks.getRuntimeEnvironmentStatus }
})

const ENV_ID = 'env-revision-host'
const HOST_NAME = 'Legacy Build Host'
const REPO_ID = 'repo-1'
const WORKTREE_ID = 'repo-1::/work'
const WORKTREE_PATH = '/work'
const HEAD_OID = 'head-oid'

const HISTORY_CAPABILITIES: NonNullable<RuntimeStatus['capabilities']> = [
  GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY,
  GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY,
  GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY
]
const BLAME_CAPABILITIES: NonNullable<RuntimeStatus['capabilities']> = [
  GIT_BLAME_CAPABILITY,
  GIT_BLAME_REVISION_RUNTIME_CAPABILITY
]

let currentStatus: RuntimeStatus = runtimeStatus([])

function runtimeStatus(capabilities: NonNullable<RuntimeStatus['capabilities']>): RuntimeStatus {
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

async function loadIsolatedModules() {
  const [
    { useAppStore },
    { useScmViewStore },
    { clearRuntimeCompatibilityCache, compatibilityEntry, runtimeCompatibilityChecks },
    { isFileBlameAnnotated, toggleFileBlame },
    { EditorDiffRevisionControls, EditorEditGitActions }
  ] = await Promise.all([
    import('@/store/index'),
    import('@/lib/source-control/scm-view/scm-view-store'),
    import('@/runtime/rpc/compatibility/runtime-compatibility-cache'),
    import('../blame/git-file-blame-toggle'),
    import('./EditorRevisionNavigation')
  ])
  return {
    useAppStore,
    useScmViewStore,
    clearRuntimeCompatibilityCache,
    compatibilityEntry,
    runtimeCompatibilityChecks,
    isFileBlameAnnotated,
    toggleFileBlame,
    EditorDiffRevisionControls,
    EditorEditGitActions
  }
}

type IsolatedModules = Awaited<ReturnType<typeof loadIsolatedModules>>

let activeModules: IsolatedModules | null = null
const toggledFileIds: string[] = []

function requireModules(): IsolatedModules {
  if (!activeModules) {
    throw new Error('expected isolated modules')
  }
  return activeModules
}

function seedHost(
  modules: IsolatedModules,
  capabilities: NonNullable<RuntimeStatus['capabilities']>
): void {
  currentStatus = runtimeStatus(capabilities)
  modules.runtimeCompatibilityChecks.set(ENV_ID, modules.compatibilityEntry(currentStatus))
  modules.useAppStore.setState({
    repos: [
      {
        id: REPO_ID,
        path: WORKTREE_PATH,
        displayName: 'Repo',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: `runtime:${ENV_ID}`
      }
    ],
    worktreesByRepo: {
      [REPO_ID]: [
        makeWorktree({
          id: WORKTREE_ID,
          repoId: REPO_ID,
          path: WORKTREE_PATH,
          hostId: `runtime:${ENV_ID}`
        })
      ]
    },
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: `runtime:${ENV_ID}`,
    runtimeEnvironments: [publicRuntimeEnvironment({ id: ENV_ID, name: HOST_NAME })],
    runtimeEnvironmentCatalogHydrated: true,
    gitStatusByWorktree: {},
    gitStatusHeadByWorktree: { [WORKTREE_ID]: HEAD_OID }
  })
}

function commitDiffFile(path: string, commitOid: string, parentOid: string): OpenFile {
  return {
    id: `diff-${commitOid}`,
    filePath: `${WORKTREE_PATH}/${path}`,
    relativePath: path,
    worktreeId: WORKTREE_ID,
    language: 'typescript',
    mode: 'diff',
    diffSource: 'commit',
    commitCompare: {
      commitOid,
      parentOid,
      compareRef: commitOid,
      baseRef: parentOid,
      compareVersion: commitOid
    },
    isDirty: false,
    runtimeEnvironmentId: ENV_ID
  }
}

function editFile(fileId: string, relativePath: string): OpenFile {
  toggledFileIds.push(fileId)
  return {
    id: fileId,
    filePath: `${WORKTREE_PATH}/${relativePath}`,
    relativePath,
    worktreeId: WORKTREE_ID,
    language: 'typescript',
    mode: 'edit',
    isDirty: false,
    runtimeEnvironmentId: ENV_ID
  }
}

function historyItem(id: string, subject: string): GitHistoryItem {
  return { id, parentIds: [], subject, message: subject }
}

function historyResult(
  options: GitHistoryOptions & { wakeWslDistro?: boolean },
  items: GitHistoryItem[]
): GitHistoryResult {
  return {
    items,
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: options.limit ?? 1,
    skip: options.skip ?? 0,
    currentRef: { id: 'main', name: 'main', revision: HEAD_OID }
  }
}

beforeEach(async () => {
  vi.resetModules()
  mocks.getRuntimeGitHistory.mockReset()
  mocks.getRuntimeGitHistory.mockResolvedValue(historyResult({}, []))
  mocks.getRuntimeGitBlame.mockReset()
  mocks.getRuntimeGitBlame.mockResolvedValue({ kind: 'unavailable' })
  mocks.getRuntimeEnvironmentStatus.mockReset()
  mocks.getRuntimeEnvironmentStatus.mockImplementation(() => Promise.resolve(currentStatus))
  activeModules = await loadIsolatedModules()
})

afterEach(() => {
  cleanup()
  if (activeModules) {
    for (const fileId of toggledFileIds) {
      if (activeModules.isFileBlameAnnotated(fileId)) {
        activeModules.toggleFileBlame(fileId)
      }
    }
    activeModules.useAppStore.setState(activeModules.useAppStore.getInitialState(), true)
    activeModules.useScmViewStore.setState(activeModules.useScmViewStore.getInitialState(), true)
    activeModules.clearRuntimeCompatibilityCache()
    activeModules = null
  }
  toggledFileIds.length = 0
  vi.resetModules()
  vi.clearAllMocks()
})

describe('editor revision header host capability gating', () => {
  it('disables previous and next revision buttons with an upgrade hint for the owning host and sends no history request when revision history is unsupported', async () => {
    const modules = requireModules()
    seedHost(modules, BLAME_CAPABILITIES)
    const file = commitDiffFile(
      'src/history-missing.ts',
      'commit-history-missing',
      'parent-history-missing'
    )
    render(<modules.EditorDiffRevisionControls file={file} viewStateId="view-1" />)
    await act(async () => {
      await Promise.resolve()
    })
    const previous = screen.getByRole('button', {
      name: 'Open Changes with Previous Revision'
    })
    const next = screen.getByRole('button', { name: 'Open Changes with Next Revision' })
    expect(previous.getAttribute('aria-disabled')).toBe('true')
    expect(previous.getAttribute('aria-description')).toBe(
      `Update Orca on ${HOST_NAME} to use Open Changes with Previous Revision`
    )
    expect(next.getAttribute('aria-disabled')).toBe('true')
    expect(next.getAttribute('aria-description')).toBe(
      `Update Orca on ${HOST_NAME} to use Open Changes with Next Revision`
    )
    fireEvent.click(previous)
    fireEvent.click(next)
    await act(async () => {
      await Promise.resolve()
    })
    expect(mocks.getRuntimeGitHistory).not.toHaveBeenCalled()
  })

  it('disables Toggle File Blame with an upgrade hint for the owning host and sends no blame request when file blame is unsupported', async () => {
    const modules = requireModules()
    seedHost(modules, HISTORY_CAPABILITIES)
    const file = editFile('file-edit-blame-missing', 'src/edit-blame-missing.ts')
    render(<modules.EditorEditGitActions file={file} viewStateId="view-1" sourceView />)
    await act(async () => {
      await Promise.resolve()
    })
    const toggle = screen.getByRole('button', { name: 'Toggle File Blame' })
    expect(toggle.getAttribute('aria-disabled')).toBe('true')
    expect(toggle.getAttribute('aria-description')).toBe(
      `Update Orca on ${HOST_NAME} to use Toggle File Blame`
    )
    fireEvent.click(toggle)
    await act(async () => {
      await Promise.resolve()
    })
    expect(modules.isFileBlameAnnotated(file.id)).toBe(false)
    expect(mocks.getRuntimeGitBlame).not.toHaveBeenCalled()
  })

  it('enables revision navigation and Toggle File Blame when both host capabilities are supported', async () => {
    const modules = requireModules()
    seedHost(modules, [...HISTORY_CAPABILITIES, ...BLAME_CAPABILITIES])
    const commitOid = 'commit-both-capabilities'
    const parentOid = 'parent-both-capabilities'
    const file = commitDiffFile('src/both-capabilities.ts', commitOid, parentOid)
    mocks.getRuntimeGitHistory.mockImplementation(
      (_git: unknown, options: GitHistoryOptions & { wakeWslDistro?: boolean }) => {
        if (options.branchOnly && options.ancestryPath && options.baseRef === commitOid) {
          return Promise.resolve(
            historyResult(options, [
              historyItem('newer-oid', 'newer commit'),
              historyItem(commitOid, 'current commit')
            ])
          )
        }
        return Promise.resolve(historyResult(options, [historyItem(parentOid, 'previous commit')]))
      }
    )
    render(<modules.EditorDiffRevisionControls file={file} viewStateId="view-1" />)
    await waitFor(() => {
      const previous = screen.getByRole('button', {
        name: 'Open Changes with Previous Revision'
      })
      const next = screen.getByRole('button', { name: 'Open Changes with Next Revision' })
      expect(previous.getAttribute('aria-disabled')).toBeNull()
      expect(next.getAttribute('aria-disabled')).toBeNull()
      expect(previous.getAttribute('aria-description')).toBeNull()
      expect(next.getAttribute('aria-description')).toBeNull()
    })
    expect(mocks.getRuntimeGitHistory).toHaveBeenCalled()

    cleanup()
    const editable = editFile('file-edit-both-capabilities', 'src/edit-both-capabilities.ts')
    render(<modules.EditorEditGitActions file={editable} viewStateId="view-1" sourceView />)
    const toggle = await screen.findByRole('button', { name: 'Toggle File Blame' })
    expect(toggle.getAttribute('aria-disabled')).toBeNull()
    expect(toggle.getAttribute('aria-description')).toBeNull()
    fireEvent.click(toggle)
    expect(modules.isFileBlameAnnotated(editable.id)).toBe(true)
  })
})
