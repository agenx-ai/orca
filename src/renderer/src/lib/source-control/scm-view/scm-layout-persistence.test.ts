// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from 'vitest'
import {
  loadScmWorkspaceLayout,
  saveScmWorkspaceLayout,
  scmLayoutScopeKey
} from './scm-layout-persistence'

beforeEach(() => {
  window.localStorage.clear()
})

describe('scm workspace layout', () => {
  it('round-trips repository expansion overrides and pane scroll offsets', () => {
    const key = scmLayoutScopeKey('local', 'folder:root')
    saveScmWorkspaceLayout(key, {
      repositoriesExpanded: { 'repo-a': true, 'repo-b': false },
      paneScrollTops: { repositories: 22, changes: 140 }
    })
    expect(loadScmWorkspaceLayout(key)).toMatchObject({
      repositoriesExpanded: { 'repo-a': true, 'repo-b': false },
      paneScrollTops: { repositories: 22, changes: 140 }
    })
  })

  it('keeps the other panes offsets when one pane saves again', () => {
    const key = scmLayoutScopeKey('local', 'worktree-1')
    saveScmWorkspaceLayout(key, { paneScrollTops: { repositories: 22, changes: 140 } })
    const saved = loadScmWorkspaceLayout(key).paneScrollTops ?? {}
    saveScmWorkspaceLayout(key, { paneScrollTops: { ...saved, views: 30 } })
    expect(loadScmWorkspaceLayout(key).paneScrollTops).toEqual({
      repositories: 22,
      changes: 140,
      views: 30
    })
  })

  it('drops invalid overrides, unknown panes and negative offsets', () => {
    const key = scmLayoutScopeKey('local', 'folder:root')
    window.localStorage.setItem(
      'orca.scm.layout.v1',
      JSON.stringify({
        [key]: {
          repositoriesExpanded: { a: true, b: 'yes' },
          paneScrollTops: { changes: -1, views: 12, other: 5 }
        }
      })
    )
    const layout = loadScmWorkspaceLayout(key)
    expect(layout.repositoriesExpanded).toEqual({ a: true })
    expect(layout.paneScrollTops).toEqual({ views: 12 })
  })
})
