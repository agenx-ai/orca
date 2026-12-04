import { describe, expect, it } from 'vitest'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import { findUncommittedRevisions, headPathOf } from './uncommitted-revisions'

const renamed: GitStatusEntry = { path: 'b.ts', oldPath: 'a.ts', status: 'renamed', area: 'staged' }
const edited: GitStatusEntry = { path: 'b.ts', status: 'modified', area: 'unstaged' }

describe('findUncommittedRevisions', () => {
  it('finds both sides of a file renamed in the index and edited since', () => {
    for (const path of ['b.ts', 'a.ts']) {
      expect(findUncommittedRevisions([renamed, edited], path)).toEqual({
        staged: renamed,
        unstaged: edited
      })
    }
    expect(headPathOf(renamed, 'b.ts')).toBe('a.ts')
  })

  it('finds an untracked file and nothing for a clean one', () => {
    const untracked: GitStatusEntry = { path: 'n.ts', status: 'untracked', area: 'untracked' }
    expect(findUncommittedRevisions([untracked], 'n.ts')).toEqual({
      staged: null,
      unstaged: untracked
    })
    expect(findUncommittedRevisions([untracked], 'c.ts')).toEqual({ staged: null, unstaged: null })
    expect(headPathOf(null, 'c.ts')).toBe('c.ts')
  })
})
