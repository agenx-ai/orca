import { describe, expect, it } from 'vitest'
import type { EditorTabView } from '../../editor/views/editor-tab-view-types'
import type { LayoutContentTab } from '../workspace-layout-model'
import { diffTabRow, type EditorRowScope } from './old-client-session-editor-rows'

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
