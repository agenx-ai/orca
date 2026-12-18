import { describe, expect, it } from 'vitest'
import type { EditorTabView } from '../../editor/views/editor-tab-view-types'
import type { LayoutEditorView } from '../editor-tabs/layout-editor-view'
import type { LayoutContentTab, WorkspaceLayout } from '../workspace-layout-model'
import { diffTabRow, editorTabRow, type EditorRowScope } from './old-client-session-editor-rows'
import { projectSessionTabs } from './old-client-session-tabs-projection'

const tab: LayoutContentTab = {
  id: 'tab-1',
  entityId: 'file-1',
  kind: 'diff',
  createdAt: 0,
  customTitle: null,
  color: null
}

function rowFor(diffSource: 'ref-worktree' | 'unstaged') {
  const view: EditorTabView = { mode: 'diff', diffSource }
  const scope: EditorRowScope = {
    key: 'wt',
    workspace: {
      worktreeId: 'wt',
      tabs: [tab],
      groups: [{ id: 'g1', tabOrder: [tab.id] }],
      editorViews: {
        [tab.id]: {
          view,
          file: {
            filePath: '/repo/a.txt',
            relativePath: 'a.txt',
            language: 'plaintext',
            runtimeEnvironmentId: null
          }
        }
      }
    },
    view: { editorDrafts: {} },
    activeTabId: null
  }
  return diffTabRow(tab, scope)
}

describe('old client diff rows', () => {
  it('lists no ref ↔ working tree diff, which an old client would show as a working-tree diff', () => {
    expect(rowFor('ref-worktree')).toBeNull()
    expect(rowFor('unstaged')).toMatchObject({ mode: 'diff', diffSource: 'unstaged' })
  })
})

const REVISION_OID = '34dc2d12519b4440cb6ecf27096b0a97d64ebb56'
const WORKING_PATH = '/repo/src/a.ts'

function contentTab(id: string, entityId: string): LayoutContentTab {
  return {
    id,
    entityId,
    kind: 'editor',
    createdAt: 0,
    customTitle: null,
    color: null
  }
}

function revisionView(oid: string, path: string): LayoutEditorView {
  return {
    view: {
      mode: 'edit',
      gitRevision: {
        oid,
        path,
        git: {
          target: { kind: 'environment', environmentId: 'env-nested' },
          worktreeId: 'nested-repo-selector',
          worktreePath: '/repo'
        }
      }
    },
    file: {
      filePath: `${WORKING_PATH}`,
      relativePath: path,
      language: 'typescript',
      runtimeEnvironmentId: 'env-nested'
    }
  }
}

function revisionWorkspace() {
  const workingTab = contentTab('tab-working', WORKING_PATH)
  const revisionTab = contentTab('tab-revision', `wt-1::revision::/repo::${REVISION_OID}::src/a.ts`)
  const revisionOnlyTab = contentTab(
    'tab-revision-only',
    'wt-1::revision::/repo::abcdef1234567890::src/b.ts'
  )
  const workspace: WorkspaceLayout = {
    worktreeId: 'wt-1',
    tabs: [workingTab, revisionTab, revisionOnlyTab],
    groups: [
      { id: 'g-editor', tabOrder: ['tab-working', 'tab-revision'] },
      { id: 'g-revision', tabOrder: ['tab-revision-only'] }
    ],
    editorFiles: [
      {
        filePath: WORKING_PATH,
        relativePath: 'src/a.ts',
        language: 'typescript'
      }
    ],
    editorViews: {
      [revisionTab.id]: revisionView(REVISION_OID, 'src/a.ts'),
      [revisionOnlyTab.id]: revisionView('abcdef1234567890', 'src/b.ts')
    }
  }
  return { workspace, workingTab, revisionTab, revisionOnlyTab }
}

describe('old client revision tab projection', () => {
  it('does not project a Git revision editor tab as a working file row', () => {
    const { workspace, workingTab, revisionTab, revisionOnlyTab } = revisionWorkspace()
    const scope: EditorRowScope = {
      key: 'wt-1',
      workspace,
      view: { editorDrafts: {} },
      activeTabId: null
    }

    expect(editorTabRow(revisionTab, scope)).toBeNull()
    expect(editorTabRow(revisionOnlyTab, scope)).toBeNull()
    expect(editorTabRow(workingTab, scope)).toMatchObject({
      type: 'file',
      id: 'tab-working',
      filePath: WORKING_PATH,
      mode: 'edit'
    })
  })

  it('omits revision tabs and leaves no empty group in session tab rows', () => {
    const { workspace } = revisionWorkspace()
    const projected = projectSessionTabs(
      'wt-1',
      workspace,
      { groups: {}, panes: {}, editorDrafts: {} },
      { tabLabels: {}, terminalRows: {}, browserTabs: {} },
      false
    )

    expect(projected.tabs.map((tab) => tab.id)).toEqual(['tab-working'])
    expect(projected.tabGroups).toEqual([
      {
        id: 'g-editor',
        activeTabId: 'tab-working',
        tabOrder: ['tab-working'],
        recentTabIds: []
      }
    ])
  })

  it('does not fall back to editorView.file when projecting revision tabs without a saved editorFiles record', () => {
    const codeRevisionTab = contentTab(
      'tab-revision-code-view-only',
      `wt-1::revision::/repo::${REVISION_OID}::src/view-only.ts`
    )
    const markdownRevisionTab = contentTab(
      'tab-revision-md-view-only',
      `wt-1::revision::/repo::${REVISION_OID}::docs/notes.md`
    )
    const workspace: WorkspaceLayout = {
      worktreeId: 'wt-1',
      tabs: [codeRevisionTab, markdownRevisionTab],
      groups: [{ id: 'g-view-only', tabOrder: [codeRevisionTab.id, markdownRevisionTab.id] }],
      editorFiles: [],
      editorViews: {
        [codeRevisionTab.id]: {
          ...revisionView(REVISION_OID, 'src/view-only.ts'),
          file: {
            filePath: '/repo/src/view-only.ts',
            relativePath: 'src/view-only.ts',
            language: 'typescript',
            worktreeId: 'wt-1',
            runtimeEnvironmentId: 'env-nested',
            readOnly: true
          }
        },
        [markdownRevisionTab.id]: {
          ...revisionView(REVISION_OID, 'docs/notes.md'),
          file: {
            filePath: '/repo/docs/notes.md',
            relativePath: 'docs/notes.md',
            language: 'markdown',
            worktreeId: 'wt-1',
            runtimeEnvironmentId: 'env-nested',
            readOnly: true
          }
        }
      }
    }
    const scope: EditorRowScope = {
      key: 'wt-1',
      workspace,
      view: { editorDrafts: {} },
      activeTabId: codeRevisionTab.id
    }

    expect(editorTabRow(codeRevisionTab, scope)).toBeNull()
    expect(editorTabRow(markdownRevisionTab, scope)).toBeNull()

    const projected = projectSessionTabs(
      'wt-1',
      workspace,
      { groups: {}, panes: {}, editorDrafts: {} },
      { tabLabels: {}, terminalRows: {}, browserTabs: {} },
      false
    )
    expect(projected.tabs).toEqual([])
    expect(projected.tabGroups).toBeUndefined()
  })
})
