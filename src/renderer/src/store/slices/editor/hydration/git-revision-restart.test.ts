// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { useAppStore } from '@/store/index'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { WorkspaceSessionState } from '../../../../../../shared/workspace-session/workspace-session-state-types'
import { parseWorkspaceSessionSalvaging } from '../../../../../../shared/workspace-session/workspace-session-salvage'
import { buildWorkspaceSessionPayload } from '../../../../lib/workspace/persistence/workspace-session'
import { makeWorktree } from '../../worktrees/worktree.test-fixture'
import type { OpenFile } from '../types/open-file'
import { makeOpenFile } from '../types/open-file.test-fixture'

const WORKTREE_ID = 'repo::/repo'
const REPO: Repo = {
  id: 'repo',
  path: '/repo',
  displayName: 'Repo',
  badgeColor: '#000000',
  addedAt: 0,
  kind: 'git',
  executionHostId: 'local'
}
const REVISION_OID = 'a'.repeat(40)

function seedCatalog(): void {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    repos: [REPO],
    worktreesByRepo: {
      repo: [
        makeWorktree({
          id: WORKTREE_ID,
          repoId: 'repo',
          path: '/repo',
          hostId: 'local',
          branch: 'refs/heads/main'
        })
      ]
    },
    detectedWorktreesByRepo: {},
    folderWorkspaces: [],
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: 'local'
  })
}

function workingFile(): OpenFile {
  return makeOpenFile({
    id: '/repo/src/a.ts',
    filePath: '/repo/src/a.ts',
    relativePath: 'src/a.ts',
    worktreeId: WORKTREE_ID,
    language: 'typescript',
    isDirty: false,
    mode: 'edit'
  })
}

function revisionFile(): OpenFile {
  return makeOpenFile({
    id: `${WORKTREE_ID}::revision::/repo::${REVISION_OID}::src/a.ts`,
    filePath: '/repo/src/a.ts',
    relativePath: 'src/a.ts',
    worktreeId: WORKTREE_ID,
    language: 'typescript',
    isDirty: false,
    mode: 'edit',
    readOnly: true,
    gitRevision: {
      oid: REVISION_OID,
      path: 'src/a.ts',
      git: {
        target: { kind: 'local' },
        worktreeId: WORKTREE_ID,
        worktreePath: '/repo'
      }
    }
  })
}

function saveSession(
  openFiles: OpenFile[],
  activeFileIdByWorktree: Record<string, string | null>
): WorkspaceSessionState {
  seedCatalog()
  const tabs = openFiles.map((file, index) => ({
    id: `tab:${file.id}`,
    entityId: file.id,
    groupId: 'g-editor',
    worktreeId: WORKTREE_ID,
    contentType: 'editor' as const,
    label: file.relativePath,
    customLabel: null,
    color: null,
    sortOrder: index,
    createdAt: index + 1
  }))
  const activeId = activeFileIdByWorktree[WORKTREE_ID]
  const activeTab = tabs.find((tab) => tab.entityId === activeId)
  useAppStore.setState({
    openFiles,
    activeFileId: activeId,
    activeFileIdByWorktree,
    unifiedTabsByWorktree: { [WORKTREE_ID]: tabs },
    groupsByWorktree: {
      [WORKTREE_ID]: [
        {
          id: 'g-editor',
          worktreeId: WORKTREE_ID,
          tabOrder: tabs.map((tab) => tab.id),
          activeTabId: activeTab?.id ?? null
        }
      ]
    },
    layoutByWorktree: { [WORKTREE_ID]: { type: 'leaf', groupId: 'g-editor' } },
    activeGroupIdByWorktree: { [WORKTREE_ID]: 'g-editor' }
  })
  const saved = buildWorkspaceSessionPayload(useAppStore.getState())
  const parsed = parseWorkspaceSessionSalvaging(JSON.parse(JSON.stringify(saved)))
  if (!parsed.ok) {
    throw new Error(parsed.error)
  }
  return parsed.value
}

function restart(session: WorkspaceSessionState): OpenFile[] {
  seedCatalog()
  // Mirror startup hydration order: workspace, tabs, then editor files.
  const state = useAppStore.getState()
  state.hydrateWorkspaceSession(session)
  state.hydrateTabsSession(session)
  state.hydrateEditorSession(session)
  return useAppStore.getState().openFiles
}

describe('revision tab across an actual restart', () => {
  it('does not restore a revision-only session as an editable working file', () => {
    const revision = revisionFile()
    const session = saveSession([revision], { [WORKTREE_ID]: revision.id })

    expect(session.openFilesByWorktree?.[WORKTREE_ID] ?? []).toEqual([])
    expect(session.activeFileIdByWorktree?.[WORKTREE_ID]).toBeUndefined()
    expect(restart(session)).toEqual([])
    expect(useAppStore.getState().activeFileId).toBeNull()
    expect(useAppStore.getState().openFiles.some((file) => file.gitRevision || file.readOnly)).toBe(
      false
    )
  })

  it('restores the working file editable without turning the revision tab into another working tab', () => {
    const working = workingFile()
    const revision = revisionFile()
    const session = saveSession([working, revision], { [WORKTREE_ID]: revision.id })

    const persisted = session.openFilesByWorktree?.[WORKTREE_ID] ?? []
    expect(persisted).toHaveLength(1)
    expect(persisted[0]).toMatchObject({ filePath: '/repo/src/a.ts', relativePath: 'src/a.ts' })
    expect(persisted[0]).not.toHaveProperty('readOnly')
    expect(persisted[0]).not.toHaveProperty('gitRevision')
    expect(session.activeFileIdByWorktree?.[WORKTREE_ID]).toBeUndefined()

    const restored = restart(session)
    expect(restored).toHaveLength(1)
    expect(restored[0]).toMatchObject({
      filePath: '/repo/src/a.ts',
      relativePath: 'src/a.ts',
      worktreeId: WORKTREE_ID,
      mode: 'edit',
      isDirty: false
    })
    expect(restored[0]?.readOnly).toBeUndefined()
    expect(restored[0]?.gitRevision).toBeUndefined()
    expect(restored[0]?.id).not.toBe(revision.id)
    expect(useAppStore.getState().openFiles.some((file) => file.gitRevision || file.readOnly)).toBe(
      false
    )
    expect(useAppStore.getState().activeFileId).toBe(restored[0]?.id)
    expect(useAppStore.getState().activeFileIdByWorktree[WORKTREE_ID]).toBe(restored[0]?.id)
  })
})
