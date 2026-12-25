// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import { useCombinedDiffSectionActions } from '@/components/editor/combined-diff/review-controls/use-combined-diff-section-actions'
import type { DiffSection } from '@/components/editor/diff/sections/diff-section-types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import {
  drawTabsFromMain,
  type TabsDrawnFromMain
} from '@/store/slices/tabs/tabs-drawn-from-main.test-fixture'
import { openRefWorkingTreeDiff } from './open-ref-working-tree-diff'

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

const getChanges = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/source-control/git/runtime-git-diff-client', async (original) => ({
  ...(await original()),
  getRuntimeGitRefWorkingTreeChanges: getChanges
}))

// The folder's root repository: the `nested:…:.` selector.
const ROOT = createFolderNestedGitSelector('folder:f1', '.')
const COMMIT = 'c'.repeat(40)
const ENTRIES = [{ path: 'new.txt', status: 'renamed' as const, oldPath: 'old.txt' }]
const section: DiffSection = {
  key: 'ref-worktree:new.txt',
  path: 'new.txt',
  status: 'renamed',
  oldPath: 'old.txt',
  originalContent: '',
  modifiedContent: '',
  collapsed: false,
  loading: false,
  dirty: false,
  diffResult: null,
  largeDiffRenderLimit: null
}

/** The same folder on each host, as a paired server's copy of a local folder is listed. */
function setFolder(...hosts: ('local' | 'runtime:env-1')[]): void {
  useAppStore.setState({
    folderWorkspaces: hosts.map((executionHostId) =>
      folder('f1', 'g1', { folderPath: '/work', executionHostId })
    ),
    projectGroups: hosts.map((executionHostId) => group('g1', 'group', { executionHostId })),
    // Focus names this machine: the tab must take its host from the listing, not from focus.
    activeWorktreeId: 'folder:f1',
    activeWorkspaceExecutionHostId: 'local',
    runtimeEnvironmentCatalogHydrated: true
  })
}

function openedTab(diffSource: OpenFile['diffSource']): OpenFile {
  const tab = useAppStore.getState().openFiles.find((file) => file.diffSource === diffSource)
  expect(tab).toBeDefined()
  return tab!
}

/** Open a file diff from the combined tab's view, as clicking its section header does. */
function openSectionFrom(file: OpenFile): void {
  const view = useAppStore
    .getState()
    .unifiedTabsByWorktree['folder:f1']?.find((tab) => tab.entityId === file.id)
  const hook = renderHook(() =>
    useCombinedDiffSectionActions({
      activeGroupId: view?.groupId,
      viewStateScopeId: view?.id,
      branchCompare: null,
      commitCompare: null,
      canOpenWorkspaceFileBrowserForPath: () => false,
      file,
      isAllMode: false,
      isBranchMode: false,
      isCommitMode: false,
      sections: [section],
      sectionsRef: { current: [section] },
      setSections: vi.fn()
    })
  )
  act(() => hook.result.current.openSection(0))
}

let main: TabsDrawnFromMain

beforeEach(async () => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  getChanges.mockReset()
  getChanges.mockResolvedValue({ commitOid: COMMIT, entries: ENTRIES })
  main = await drawTabsFromMain(useAppStore)
})
afterEach(() => {
  cleanup()
  main.close()
})

describe('openRefWorkingTreeDiff', () => {
  it("shows the folder root repo's tab in its folder workspace, reading through the folder", async () => {
    setFolder('local')

    await openRefWorkingTreeDiff({
      context: { target: { kind: 'local' }, worktreeId: ROOT, worktreePath: '/work' },
      ref: 'feature',
      label: 'feature'
    })

    // Opening the diff is a user act, so it may start the repository's stopped WSL distro.
    expect(getChanges).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'feature', {
      wakeWslDistro: true
    })
    await main.settle()
    const state = useAppStore.getState()
    const tab = openedTab('combined-ref-worktree')
    expect(state.unifiedTabsByWorktree['folder:f1']?.map((entry) => entry.entityId)).toEqual([
      tab.id
    ])
    expect(state.unifiedTabsByWorktree[ROOT] ?? []).toEqual([])
    expect(getEditorFileReadContext(state, tab, '/work')).toMatchObject({
      target: { kind: 'local' },
      worktreeId: ROOT
    })
  })

  it('keeps the listing host for the tab and the file diffs opened from it', async () => {
    setFolder('local', 'runtime:env-1')

    await openRefWorkingTreeDiff({
      context: {
        target: { kind: 'environment', environmentId: 'env-1' },
        worktreeId: ROOT,
        worktreePath: '/work'
      },
      ref: 'feature',
      label: 'feature'
    })
    await main.settle()
    const combined = openedTab('combined-ref-worktree')
    openSectionFrom(combined)
    await main.settle()

    const state = useAppStore.getState()
    const fileTab = openedTab('ref-worktree')
    expect(fileTab).toMatchObject({
      filePath: '/work/new.txt',
      relativePath: 'new.txt',
      branchOldPath: 'old.txt',
      refWorktreeCompare: { ref: 'feature', commitOid: COMMIT }
    })
    for (const tab of [combined, fileTab]) {
      expect(getEditorFileReadContext(state, tab, '/work')).toMatchObject({
        target: { kind: 'environment', environmentId: 'env-1' },
        worktreeId: ROOT
      })
    }
    expect(state.unifiedTabsByWorktree['folder:f1']?.map((entry) => entry.entityId).sort()).toEqual(
      [combined.id, fileTab.id].sort()
    )
  })

  it("tells the caller when the host's list is too large to send", async () => {
    setFolder('local')
    getChanges.mockResolvedValue({ commitOid: COMMIT, entries: [], tooLarge: { entryCount: 9 } })

    await expect(
      openRefWorkingTreeDiff({
        context: { target: { kind: 'local' }, worktreeId: ROOT, worktreePath: '/work' },
        ref: 'feature',
        label: 'feature'
      })
    ).rejects.toThrow('9')
    expect(useAppStore.getState().openFiles).toEqual([])
  })
})
