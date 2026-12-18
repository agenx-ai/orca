import { afterEach, describe, expect, it } from 'vitest'
import type { GitRevisionFile } from '../../../../../../shared/editor/views/editor-tab-view-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { emptyLayoutBeside } from '../../../../../../shared/workspace-layout/invariants/workspace-layout-model-rules'
import { projectSessionTabs } from '../../../../../../shared/workspace-layout/old-client/old-client-session-tabs-projection'
import { restoresSavedContentTab } from '../../../../../../shared/workspace-layout/editor-tabs/saved-editor-tab-restore'
import { resolveStoredWorkspaceTabs } from '../../../../../../shared/workspace-layout/persistence/workspace-layout-stored-views'
import { saveWorkspaceLayout } from '../../../../../../shared/workspace-layout/persistence/workspace-layout-save'
import {
  publishWorkspaceLayout,
  type PublishedWorkspaceLayout
} from '../../../../../../shared/workspace-layout/published-layout/workspace-layout-published'
import { workspaceLayoutFromPublished } from '../../../../../../shared/workspace-layout/published-layout/workspace-layout-from-published'
import { applyLayoutCommand } from '../../../../../../shared/workspace-layout/workspace-layout-commands'
import type {
  LayoutCommand,
  LayoutContext
} from '../../../../../../shared/workspace-layout/workspace-layout-command-types'
import type {
  WorkspaceLayout,
  WorkspaceLayoutModel
} from '../../../../../../shared/workspace-layout/workspace-layout-model'
import { buildMobileSessionTabSnapshots } from '@/runtime/sync-runtime-graph/mobile-session-snapshots'
import { graphState } from '@/runtime/sync-runtime-graph/graph-state'
import { isMobilePublishableOpenFile } from '@/runtime/sync-runtime-graph/mobile-session-surfaces'
import { buildRuntimeMobileEditorDraftsProjection } from '@/runtime/sync-runtime-graph/sync-projections'
import { createTestStore, seedStore } from '@/store/testing/app-store-test-fixture'
import { buildHydratedTabState } from '@/store/slices/tabs/tabs-hydration'
import { TEST_REPO } from '@/store/repos/repo.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Tab, TabGroup } from '../../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { OpenFile } from '../types/open-file'
import { editorTabContent } from './editor-tab-open-through-layout-owner'
import { layoutEditorViewOfOpenFile, openFileOfLayoutEditorView } from './open-file-layout-view'

const WORKTREE_ID = 'wt-1'
const WORKING_PATH = '/repo/src/a.ts'
const SECOND_REVISION_PATH = '/repo/src/b.ts'
const REVISION_OID = '34dc2d12519b4440cb6ecf27096b0a97d64ebb56'
const REVISION_PATH = 'src/a.ts'
const REVISION_WT = 'repo-1::/repo'
const REVISION_FILE_ID = `${WORKTREE_ID}::revision::/repo::${REVISION_OID}::${REVISION_PATH}`
const REVISION_ONLY_FILE_ID = `${WORKTREE_ID}::revision::/repo::${REVISION_OID}::src/b.ts`

const revision: GitRevisionFile = {
  oid: REVISION_OID,
  path: REVISION_PATH,
  git: {
    target: { kind: 'environment', environmentId: 'env-nested' },
    worktreeId: REVISION_WT,
    worktreePath: '/repo',
    connectionId: 'ssh-connection-1'
  }
}

const revisionFile: OpenFile = {
  id: REVISION_FILE_ID,
  filePath: WORKING_PATH,
  relativePath: REVISION_PATH,
  worktreeId: WORKTREE_ID,
  language: 'typescript',
  isDirty: false,
  mode: 'edit',
  readOnly: true,
  gitRevision: revision
}

const revisionOnlyFile: OpenFile = {
  id: REVISION_ONLY_FILE_ID,
  filePath: SECOND_REVISION_PATH,
  relativePath: 'src/b.ts',
  worktreeId: WORKTREE_ID,
  language: 'typescript',
  isDirty: false,
  mode: 'edit',
  readOnly: true,
  gitRevision: { ...revision, path: 'src/b.ts' }
}

const workingFile: OpenFile = {
  id: WORKING_PATH,
  filePath: WORKING_PATH,
  relativePath: REVISION_PATH,
  worktreeId: WORKTREE_ID,
  language: 'typescript',
  isDirty: false,
  mode: 'edit'
}

function layoutContext(): LayoutContext {
  let seq = 0
  return {
    mintId: () => `minted-${++seq}`,
    mintLeafId: () => `leaf-${++seq}`,
    now: () => 1_700_000_000_000 + seq
  }
}

function applyCommandOrThrow(
  model: WorkspaceLayoutModel,
  command: LayoutCommand,
  context: LayoutContext
): WorkspaceLayoutModel {
  const result = applyLayoutCommand(model, command, context)
  if (!result.ok) {
    throw new Error(`layout command ${command.type} refused: ${result.code}`)
  }
  return result.model
}

function buildLayoutModelThroughProductionCommands(): {
  model: WorkspaceLayoutModel
  workspace: WorkspaceLayout
} {
  const context = layoutContext()
  let model: WorkspaceLayoutModel = {
    hostId: LOCAL_EXECUTION_HOST_ID,
    workspaces: {},
    records: {},
    legacy: { terminalRowOwners: {} }
  }
  model = applyCommandOrThrow(
    model,
    {
      type: 'openEditorTab',
      workspace: WORKTREE_ID,
      tabId: 'tab-working',
      fileId: workingFile.id,
      contentType: 'editor',
      groupId: 'g-editor',
      ...editorTabContent(workingFile, WORKTREE_ID)
    },
    context
  )
  model = applyCommandOrThrow(
    model,
    {
      type: 'openEditorTab',
      workspace: WORKTREE_ID,
      tabId: 'tab-revision',
      fileId: revisionFile.id,
      contentType: 'editor',
      groupId: 'g-editor',
      ...editorTabContent(revisionFile, WORKTREE_ID)
    },
    context
  )
  model = applyCommandOrThrow(
    model,
    {
      type: 'openEditorTab',
      workspace: WORKTREE_ID,
      tabId: 'tab-revision-only',
      fileId: revisionOnlyFile.id,
      contentType: 'editor',
      groupId: 'g-revision',
      split: { besideGroupId: 'g-editor', direction: 'right' },
      ...editorTabContent(revisionOnlyFile, WORKTREE_ID)
    },
    context
  )
  const workspace = model.workspaces[WORKTREE_ID]
  if (!workspace) {
    throw new Error('expected workspace layout after openEditorTab commands')
  }
  return { model, workspace }
}

function presetMobileSessionState(store: ReturnType<typeof createTestStore>): {
  worktreeId: string
  workingTabId: string
  revisionTabId: string
  revisionOnlyTabId: string
} {
  const worktreeId = `${TEST_REPO.id}::/wt-remote`
  const remoteHostId = toRuntimeExecutionHostId('env-remote')
  const workingTabId = 'mobile-tab-working'
  const revisionTabId = 'mobile-tab-revision'
  const revisionOnlyTabId = 'mobile-tab-revision-only'
  const tabs: Tab[] = [
    {
      id: workingTabId,
      entityId: WORKING_PATH,
      groupId: 'mobile-group-editor',
      worktreeId,
      contentType: 'editor',
      label: 'a.ts',
      customLabel: null,
      color: null,
      sortOrder: 0,
      createdAt: 1
    },
    {
      id: revisionTabId,
      entityId: REVISION_FILE_ID,
      groupId: 'mobile-group-editor',
      worktreeId,
      contentType: 'editor',
      label: 'Revision a.ts',
      customLabel: null,
      color: null,
      sortOrder: 1,
      createdAt: 2
    },
    {
      id: revisionOnlyTabId,
      entityId: REVISION_ONLY_FILE_ID,
      groupId: 'mobile-group-revision',
      worktreeId,
      contentType: 'editor',
      label: 'Revision b.ts',
      customLabel: null,
      color: null,
      sortOrder: 2,
      createdAt: 3
    }
  ]
  const groups: TabGroup[] = [
    {
      id: 'mobile-group-editor',
      worktreeId,
      activeTabId: workingTabId,
      tabOrder: [workingTabId, revisionTabId]
    },
    {
      id: 'mobile-group-revision',
      worktreeId,
      activeTabId: revisionOnlyTabId,
      tabOrder: [revisionOnlyTabId]
    }
  ]
  const revisionInMobile: OpenFile = { ...revisionFile, worktreeId }
  const revisionOnlyInMobile: OpenFile = { ...revisionOnlyFile, worktreeId }
  seedStore(store, {
    repos: [{ ...TEST_REPO, executionHostId: remoteHostId }],
    worktreesByRepo: {
      [TEST_REPO.id]: [
        makeWorktree({
          id: worktreeId,
          repoId: TEST_REPO.id,
          path: '/wt-remote',
          hostId: remoteHostId
        })
      ]
    },
    unifiedTabsByWorktree: { [worktreeId]: tabs },
    groupsByWorktree: { [worktreeId]: groups },
    activeGroupIdByWorktree: { [worktreeId]: 'mobile-group-editor' },
    activeTabIdByWorktree: { [worktreeId]: workingTabId },
    activeTabId: workingTabId,
    activeWorktreeId: worktreeId,
    activeFileIdByWorktree: { [worktreeId]: WORKING_PATH },
    activeTabTypeByWorktree: { [worktreeId]: 'editor' },
    activeTabType: 'editor',
    openFiles: [{ ...workingFile, worktreeId }, revisionInMobile, revisionOnlyInMobile]
  })
  return { worktreeId, workingTabId, revisionTabId, revisionOnlyTabId }
}

afterEach(() => {
  graphState.mobileSessionSnapshotCacheByWorktree.clear()
  graphState.publishedMobileSessionSnapshotByWorktree.clear()
  graphState.mobileSessionPublicationSources = null
  graphState.cachedOpenFileIndexesSource = null
  graphState.cachedOpenFileIndexes = null
  graphState.cachedEditorDraftHashes = null
  graphState.cachedLiveFolderWorkspaceIds = null
  graphState.cachedMobileSessionWorktreeIds = null
  graphState.mainListedWorkspacesMemo = null
})

describe('revision tabs in live layout frames and projections', () => {
  it('retains revision SHA, path, repository, target and connectionId in the live published frame, decoded view and reopened OpenFile', () => {
    const expectedRevision = {
      oid: REVISION_OID,
      path: REVISION_PATH,
      git: {
        target: { kind: 'environment', environmentId: 'env-nested' },
        worktreeId: REVISION_WT,
        worktreePath: '/repo',
        connectionId: 'ssh-connection-1'
      }
    }
    const view = layoutEditorViewOfOpenFile(revisionFile)
    expect(view).not.toBeNull()
    expect(view).toMatchObject({
      view: { mode: 'edit', gitRevision: expectedRevision },
      file: {
        filePath: WORKING_PATH,
        relativePath: REVISION_PATH,
        language: 'typescript',
        worktreeId: WORKTREE_ID,
        readOnly: true
      }
    })

    const { workspace } = buildLayoutModelThroughProductionCommands()
    const frame = publishWorkspaceLayout(workspace, 'local')
    const publishedRevisionTab = frame.tabs.find((tab) => tab.id === 'tab-revision')
    expect(publishedRevisionTab?.editorView).toMatchObject({
      view: { mode: 'edit', gitRevision: expectedRevision }
    })

    const decoded: PublishedWorkspaceLayout = frame
    const decodedWorkspace = workspaceLayoutFromPublished(decoded)
    const decodedView = decodedWorkspace.editorViews?.['tab-revision']
    expect(decodedView?.view).toMatchObject({
      mode: 'edit',
      gitRevision: expectedRevision
    })
    if (!decodedView) {
      throw new Error('expected decoded revision editor view')
    }
    const reopened = openFileOfLayoutEditorView(decodedView, {
      entityId: REVISION_FILE_ID,
      worktreeId: WORKTREE_ID
    })
    expect(reopened).toMatchObject({
      id: REVISION_FILE_ID,
      worktreeId: WORKTREE_ID,
      filePath: WORKING_PATH,
      relativePath: REVISION_PATH,
      readOnly: true,
      mode: 'edit',
      gitRevision: expectedRevision
    })
  })

  it('excludes revision tabs and empty revision-only groups from Web/old-client session tab projection and open-file draft publication', () => {
    expect(isMobilePublishableOpenFile(revisionFile)).toBe(false)
    expect(isMobilePublishableOpenFile(workingFile)).toBe(true)

    const { workspace } = buildLayoutModelThroughProductionCommands()
    const projected = projectSessionTabs(
      WORKTREE_ID,
      workspace,
      { groups: {}, panes: {}, editorDrafts: {} },
      { tabLabels: {}, terminalRows: {}, browserTabs: {} },
      false
    )
    expect(projected.tabs.map((tab) => tab.id)).toEqual(['tab-working'])
    expect(projected.tabs.map((tab) => tab.id)).not.toContain('tab-revision')
    expect(projected.tabs.map((tab) => tab.id)).not.toContain('tab-revision-only')
    expect(projected.tabGroups).toEqual([
      {
        id: 'g-editor',
        activeTabId: 'tab-working',
        tabOrder: ['tab-working'],
        recentTabIds: []
      }
    ])
    expect(projected.tabGroupLayout).toEqual({ type: 'leaf', groupId: 'g-editor' })

    const workingMarkdown: OpenFile = {
      ...workingFile,
      id: '/repo/README.md',
      filePath: '/repo/README.md',
      relativePath: 'README.md',
      language: 'markdown'
    }
    const revisionMarkdown: OpenFile = {
      ...revisionFile,
      id: `${WORKTREE_ID}::revision::/repo::${REVISION_OID}::README.md`,
      filePath: '/repo/README.md',
      relativePath: 'README.md',
      language: 'markdown',
      gitRevision: { ...revision, path: 'README.md' }
    }
    const publishedDrafts = buildRuntimeMobileEditorDraftsProjection(
      {
        [workingMarkdown.id]: '# working draft',
        [revisionMarkdown.id]: '# revision draft should stay private'
      },
      [workingMarkdown, revisionMarkdown]
    )
    expect([...publishedDrafts.entries()]).toEqual([[workingMarkdown.id, '# working draft']])
  })

  it('shows no revision tab and no empty group in the mobile session snapshot', () => {
    const store = createTestStore()
    const { worktreeId, workingTabId, revisionTabId, revisionOnlyTabId } =
      presetMobileSessionState(store)

    const snapshots = buildMobileSessionTabSnapshots(store.getState(), false)
    const snapshot = snapshots.find((entry) => entry.worktree === worktreeId)
    expect(snapshot).toBeDefined()
    if (!snapshot) {
      throw new Error('expected a mobile session snapshot for the remote workspace')
    }
    expect(snapshot.tabs.map((tab) => tab.id)).toEqual([workingTabId])
    expect(snapshot.tabs.map((tab) => tab.id)).not.toContain(revisionTabId)
    expect(snapshot.tabs.map((tab) => tab.id)).not.toContain(revisionOnlyTabId)
    expect(snapshot.tabGroups).toEqual([
      {
        id: 'mobile-group-editor',
        activeTabId: workingTabId,
        tabOrder: [workingTabId],
        recentTabIds: []
      }
    ])
  })

  it('omits gitRevision tabs from workspace editorFiles and saved openFilesByWorktree through the production editorTabContent and saveWorkspaceLayout path', () => {
    const revisionContent = editorTabContent(revisionFile, WORKTREE_ID)
    expect(revisionContent.file).toBeUndefined()
    expect(revisionContent.view?.view).toMatchObject({ mode: 'edit', gitRevision: revision })

    const workingContent = editorTabContent(workingFile, WORKTREE_ID)
    expect(workingContent.file).toMatchObject({ filePath: WORKING_PATH })

    const { model, workspace } = buildLayoutModelThroughProductionCommands()
    expect(workspace.editorFiles?.map((file) => file.filePath)).toEqual([WORKING_PATH])

    const saved = saveWorkspaceLayout({
      ...emptyLayoutBeside(),
      layout: model
    })
    const savedTabs = saved.unifiedTabs?.[WORKTREE_ID] ?? []
    expect(savedTabs.map((tab) => tab.id)).toContain('tab-revision')
    expect(saved.openFilesByWorktree?.[WORKTREE_ID]?.map((file) => file.filePath)).toEqual([
      WORKING_PATH
    ])
    expect(saved.openFilesByWorktree?.[WORKTREE_ID]?.map((file) => file.filePath)).not.toContain(
      SECOND_REVISION_PATH
    )
  })

  it('drops revision tabs and leaves no empty group when restoring a saved session', () => {
    const { model } = buildLayoutModelThroughProductionCommands()
    const saved = saveWorkspaceLayout({ ...emptyLayoutBeside(), layout: model })
    const resolved = resolveStoredWorkspaceTabs(saved, WORKTREE_ID, [], {
      mintId: (seed) => `minted:${seed}`,
      editorViewsOf: () => ({})
    })

    expect(resolved.unified.map((tab) => tab.entry.id)).toEqual(['tab-working'])
    expect(resolved.prunedTransientTabs).toBe(true)

    const hydrated = buildHydratedTabState(saved, new Set([WORKTREE_ID]))
    expect(hydrated.unifiedTabsByWorktree[WORKTREE_ID]?.map((tab) => tab.id)).toEqual([
      'tab-working'
    ])
    expect(hydrated.groupsByWorktree[WORKTREE_ID]).toMatchObject([
      { id: 'g-editor', tabOrder: ['tab-working'] }
    ])
    expect(hydrated.groupsByWorktree[WORKTREE_ID]?.map((group) => group.id)).not.toContain(
      'g-revision'
    )
    expect(hydrated.layoutByWorktree[WORKTREE_ID]).toEqual({ type: 'leaf', groupId: 'g-editor' })
    expect(hydrated.activeGroupIdByWorktree[WORKTREE_ID]).toBe('g-editor')
  })

  it('keeps a retained revision view and does not mistake a file path containing the marker for one', () => {
    const revisionTab = { contentType: 'editor' as const, entityId: REVISION_FILE_ID }
    expect(restoresSavedContentTab(revisionTab, new Set(), () => true)).toBe(true)
    expect(restoresSavedContentTab(revisionTab, new Set(), () => false)).toBe(false)
    expect(
      restoresSavedContentTab(
        { contentType: 'editor', entityId: '/repo/src/x::revision::y.ts' },
        new Set(),
        () => false
      )
    ).toBe(true)
  })
})
