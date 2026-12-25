import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { makeWorktree } from '../../../store/slices/worktrees/worktree.test-fixture'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { buildLayoutFrameSlices } from '@/store/workspace-layout/frames/workspace-layout-frame-slices'

vi.mock('@/store/index', async () => {
  const { createEditorTabsStore } =
    await import('../../../store/slices/editor/editor-slice-test-harness')
  return { useAppStore: createEditorTabsStore() }
})

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeRpcClientWithLayoutApply(await importOriginal())
)
vi.mock('@/runtime/workspace-layout/frames/runtime-layout-client', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeLayoutClientWithTestFrames(await importOriginal())
)

const { useAppStore: store } = await import('@/store/index')
const { drawTabsFromMain } = await import('@/store/slices/tabs/tabs-drawn-from-main.test-fixture')
const {
  findOpenGitGraphTabId,
  gitGraphScope,
  gitGraphTabHost,
  gitGraphTabId,
  gitGraphTabIdHost,
  gitGraphUpdateMessage,
  openGitGraph
} = await import('./git-graph-tab')
const { editorTabWorkspace } = await import('@/store/slices/editor/tabs/workspace-editor-files')

const CHILD = 'repo-1::/repo'
const OTHER_CHILD = 'repo-2::/other'
const CHILD_GRAPH = gitGraphTabId(CHILD, 'local')
const OTHER_CHILD_GRAPH = gitGraphTabId(OTHER_CHILD, 'local')

function repo(id: string, path: string): Repo {
  return { id, path, displayName: id, badgeColor: '#000000', addedAt: 0 }
}

const baseRepo: Repo = { ...repo('r', '/repo'), executionHostId: 'local' }
const local = makeWorktree({ id: 'r::/repo', repoId: 'r', path: '/repo', hostId: 'local' })

let main: Awaited<ReturnType<typeof drawTabsFromMain>> | undefined

afterEach(() => main?.close())

async function seedFolder(): Promise<void> {
  store.setState(store.getInitialState(), true)
  store.setState({
    activeWorktreeId: 'folder:F',
    repos: [repo('repo-1', '/repo'), repo('repo-2', '/other')],
    worktreesByRepo: {
      'repo-1': [makeWorktree({ id: CHILD, repoId: 'repo-1', path: '/repo' })],
      'repo-2': [makeWorktree({ id: OTHER_CHILD, repoId: 'repo-2', path: '/other' })]
    }
  })
  main = await drawTabsFromMain(store)
}

/** Opens the graph, then waits for main's answer and the frame that draws it. */
async function open(...args: Parameters<typeof openGitGraph>): Promise<void> {
  await openGitGraph(...args)
  await main?.settle()
}

it('opens a folder section repo graph in the folder workspace, one tab per repo', async () => {
  await seedFolder()
  await open(CHILD, undefined, 'folder:F')
  await open(OTHER_CHILD, undefined, 'folder:F')
  await open(CHILD, undefined, 'folder:F')

  const state = store.getState()
  expect(state.unifiedTabsByWorktree[CHILD] ?? []).toEqual([])
  expect(state.unifiedTabsByWorktree['folder:F'].map((tab) => tab.entityId)).toEqual([
    CHILD_GRAPH,
    OTHER_CHILD_GRAPH
  ])
  const [group] = state.groupsByWorktree['folder:F']
  expect(
    state.unifiedTabsByWorktree['folder:F'].find((tab) => tab.id === group.activeTabId)
  ).toMatchObject({ entityId: CHILD_GRAPH })
})

it('shows a graph already open in the child as its own tab in the folder', async () => {
  await seedFolder()
  await open(CHILD)
  await open(CHILD, undefined, 'folder:F')

  const state = store.getState()
  expect(state.openFiles.filter((file) => file.mode === 'git-graph')).toHaveLength(1)
  const [childTab] = state.unifiedTabsByWorktree[CHILD]
  const [folderTab] = state.unifiedTabsByWorktree['folder:F']
  expect(folderTab.entityId).toBe(childTab.entityId)
  // The graph view places its commit diffs in the workspace that shows it.
  expect(editorTabWorkspace(state.unifiedTabsByWorktree, folderTab.id)).toBe('folder:F')
  expect(editorTabWorkspace(state.unifiedTabsByWorktree, childTab.id)).toBe(CHILD)
})

it('places a child graph in the split target when the folder does not show it yet', async () => {
  await seedFolder()
  await open(OTHER_CHILD, undefined, 'folder:F')
  await open(CHILD)
  const [sourceGroup] = store.getState().groupsByWorktree['folder:F']
  const splitTarget = vi.fn(
    () => store.getState().createEmptySplitGroup('folder:F', sourceGroup.id, 'right') ?? undefined
  )

  await open(CHILD, splitTarget, 'folder:F')
  await open(CHILD, splitTarget, 'folder:F')

  const state = store.getState()
  const splitGroupId = splitTarget.mock.results[0]?.value
  expect(splitTarget).toHaveBeenCalledTimes(1)
  expect(splitGroupId).toBeDefined()
  expect(
    state.unifiedTabsByWorktree['folder:F'].find((tab) => tab.entityId === CHILD_GRAPH)
  ).toMatchObject({ groupId: splitGroupId })
})

it('opens one graph tab per host for a worktree id listed on two hosts', async () => {
  store.setState(store.getInitialState(), true)
  store.setState({
    activeWorktreeId: local.id,
    activeWorkspaceExecutionHostId: 'local',
    repos: [baseRepo, { ...baseRepo, executionHostId: 'ssh:box' }],
    worktreesByRepo: { r: [local, { ...local, hostId: 'ssh:box' }] }
  })
  main = await drawTabsFromMain(store)
  await open(local.id, undefined, undefined, 'local')
  await open(local.id, undefined, undefined, 'ssh:box')
  await open(local.id, undefined, undefined, 'local')

  const state = store.getState()
  const localGraph = gitGraphTabId(local.id, 'local')
  const sshGraph = gitGraphTabId(local.id, 'ssh:box')
  expect(state.openFiles.map((file) => file.id)).toEqual([localGraph, sshGraph])
  expect(state.unifiedTabsByWorktree[local.id].map((tab) => [tab.id, tab.entityId])).toEqual([
    [localGraph, localGraph],
    [sshGraph, sshGraph]
  ])
  const [group] = state.groupsByWorktree[local.id]
  expect(group.activeTabId).toBe(localGraph)
})

it('opens nothing for a removed worktree', async () => {
  store.setState(store.getInitialState(), true)
  store.setState({
    repos: [baseRepo],
    worktreesByRepo: { r: [{ ...local, removing: true, removalRecorded: true }] }
  })

  expect(await openGitGraph(local.id, undefined, undefined, 'local')).toBeUndefined()
  expect(store.getState().openFiles).toEqual([])
})

it('opens nothing when a worktree id listed on two hosts names neither', async () => {
  store.setState(store.getInitialState(), true)
  store.setState({
    repos: [baseRepo, { ...baseRepo, executionHostId: 'ssh:box' }],
    worktreesByRepo: { r: [local, { ...local, hostId: 'ssh:box' }] }
  })

  expect(await openGitGraph(local.id)).toBeUndefined()
  expect(store.getState().openFiles).toEqual([])
})

it('names the host that needs the update', () => {
  store.setState(store.getInitialState(), true)
  store.setState({
    repos: [{ ...baseRepo, executionHostId: 'runtime:env-1' }],
    worktreesByRepo: { r: [{ ...local, hostId: 'runtime:env-1' }] },
    runtimeEnvironments: [publicRuntimeEnvironment({ id: 'env-1', name: 'build-box' })]
  })

  expect(gitGraphUpdateMessage(local.id)).toBe('Update Orca on build-box to open the Git Graph')
})

const FOLDER_ID = 'folder-repo::/root/work'

describe('gitGraphScope', () => {
  it('scopes a repo nested in an "Open as Folder" project on a runtime host', () => {
    const folderRepo = {
      ...baseRepo,
      id: 'folder-repo',
      path: '/root/work',
      kind: 'folder' as const,
      executionHostId: 'runtime:env-1' as const
    }
    const folderWorktree = {
      ...local,
      id: FOLDER_ID,
      repoId: 'folder-repo',
      path: '/root/work',
      hostId: 'runtime:env-1' as const
    }
    const selector = createFolderNestedGitSelector(FOLDER_ID, 'services/api')

    const scope = gitGraphScope(selector, {
      repos: [folderRepo],
      worktreesByRepo: { 'folder-repo': [folderWorktree] },
      detectedWorktreesByRepo: {},
      activeWorktreeId: FOLDER_ID,
      activeWorkspaceExecutionHostId: 'runtime:env-1'
    })

    expect(scope?.worktree.path).toBe('/root/work/services/api')
    expect(scope?.route).toEqual({
      executionHostId: 'runtime:env-1',
      runtimeEnvironmentId: 'env-1'
    })
    expect(scope?.target).toEqual({ kind: 'environment', environmentId: 'env-1' })
  })
})

function graphFile(id: string, executionHostId: ExecutionHostId | null = null) {
  return {
    id,
    ...(executionHostId
      ? {
          operationProvenance: {
            generation: {
              route: { executionHostId, runtimeEnvironmentId: null },
              runtimeConnectionGeneration: null,
              runtimePairingRevision: undefined,
              runtimeSshGeneration: null,
              nestedSshGeneration: null,
              directSshGeneration: null
            },
            ownershipProjection: 'explicit' as const
          }
        }
      : {})
  }
}

describe('git graph tab ids', () => {
  it('gives the same worktree id on two hosts two tab ids that name their hosts', () => {
    expect(gitGraphTabId('r::/repo', 'local')).toBe('r::/repo::git-graph::local')
    expect(gitGraphTabId('r::/repo', 'ssh:box')).toBe('r::/repo::git-graph::ssh:box')
    expect(gitGraphTabIdHost('r::/repo::git-graph::ssh:box')).toBe('ssh:box')
    expect(gitGraphTabIdHost('r::/repo::git-graph')).toBeNull()
  })

  it('focuses only the tab of the requested host', () => {
    const state = {
      repos: [],
      worktreesByRepo: {},
      detectedWorktreesByRepo: {},
      openFiles: [graphFile('r::/repo::git-graph::ssh:box', 'ssh:box')]
    }

    expect(findOpenGitGraphTabId(state, 'r::/repo', 'ssh:box')).toBe('r::/repo::git-graph::ssh:box')
    expect(findOpenGitGraphTabId(state, 'r::/repo', 'local')).toBeNull()
  })

  it('reuses an unqualified tab saved before ids carried hosts on the host it opened on', () => {
    const state = {
      repos: [],
      worktreesByRepo: {},
      detectedWorktreesByRepo: {},
      openFiles: [graphFile('r::/repo::git-graph', 'runtime:env-1')]
    }

    expect(findOpenGitGraphTabId(state, 'r::/repo', 'runtime:env-1')).toBe('r::/repo::git-graph')
    expect(findOpenGitGraphTabId(state, 'r::/repo', 'local')).toBeNull()
  })

  it('routes a restored unqualified tab without provenance by its worktree host', () => {
    const state = {
      repos: [baseRepo],
      worktreesByRepo: { r: [local] },
      detectedWorktreesByRepo: {},
      activeWorktreeId: local.id,
      activeWorkspaceExecutionHostId: 'local' as const,
      openFiles: [graphFile('r::/repo::git-graph')]
    }

    expect(gitGraphTabHost({ tabId: 'r::/repo::git-graph', worktreeId: local.id }, state)).toBe(
      'local'
    )
    expect(findOpenGitGraphTabId(state, local.id, 'local')).toBe('r::/repo::git-graph')
  })
})

describe('restored unqualified git graph tabs', () => {
  const LEGACY_ID = 'r::/repo::git-graph'
  // The same worktree id on this machine and on an SSH host; the saved graph tab belongs to the SSH copy.
  function restoredState() {
    const slices = buildLayoutFrameSlices({
      layouts: {
        [local.id]: {
          worktreeId: local.id,
          groups: [{ id: 'g1', tabIds: [LEGACY_ID] }],
          tabs: [
            {
              id: LEGACY_ID,
              kind: 'git-graph',
              entityId: LEGACY_ID,
              executionHostId: 'ssh:box',
              createdAt: 1,
              customTitle: null,
              color: null,
              editorView: {
                view: { mode: 'git-graph' },
                file: {
                  worktreeId: local.id,
                  filePath: LEGACY_ID,
                  relativePath: 'Git Graph',
                  language: 'plaintext'
                }
              }
            }
          ],
          editorFiles: [],
          browserTabs: []
        }
      },
      facts: { tabLabels: {}, terminalRows: {}, scrollback: {}, browserTabs: {} },
      view: {
        activeRepoId: null,
        activeWorktreeId: null,
        activeTabId: null,
        groups: {},
        lastFocusedAt: {},
        panes: {},
        editorDrafts: {}
      }
    })
    return {
      repos: [baseRepo, { ...baseRepo, executionHostId: 'ssh:box' as const }],
      worktreesByRepo: { r: [local, { ...local, hostId: 'ssh:box' as const }] },
      detectedWorktreesByRepo: {},
      // The local copy is selected while the SSH copy's tab is restored.
      activeWorktreeId: local.id,
      activeWorkspaceExecutionHostId: 'local' as const,
      openFiles: slices.openFiles,
      unifiedTabsByWorktree: slices.unifiedTabsByWorktree
    }
  }

  it('keeps the host the layout saved instead of the active selection', () => {
    const state = restoredState()

    expect(state.openFiles.map((file) => file.id)).toEqual([LEGACY_ID])
    expect(gitGraphTabHost({ tabId: LEGACY_ID, worktreeId: local.id }, state)).toBe('ssh:box')
    expect(findOpenGitGraphTabId(state, local.id, 'local')).toBeNull()
    expect(findOpenGitGraphTabId(state, local.id, 'ssh:box')).toBe(LEGACY_ID)
  })

  it('claims no host for a tab whose host is unknown when the id is listed on several', () => {
    const state = { ...restoredState(), unifiedTabsByWorktree: {} }

    expect(gitGraphTabHost({ tabId: LEGACY_ID, worktreeId: local.id }, state)).toBeUndefined()
    expect(findOpenGitGraphTabId(state, local.id, 'local')).toBeNull()
  })
})
