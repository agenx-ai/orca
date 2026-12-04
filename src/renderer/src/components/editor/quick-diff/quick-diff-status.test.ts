import { describe, expect, it } from 'vitest'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import {
  isQuickDiffStatusObserved,
  quickDiffStatusKey,
  quickDiffStatusSkips
} from './quick-diff-status'

const row = (entry: Partial<GitStatusEntry>): GitStatusEntry => ({
  path: 'src/a.ts',
  status: 'modified',
  area: 'unstaged',
  ...entry
})

describe('quick diff status', () => {
  it('rereads the baseline only for status that can move the index', () => {
    const key = (entries: GitStatusEntry[]): string => quickDiffStatusKey(entries, 'src/a.ts')
    // A save changes unstaged counts only.
    expect(key([row({ added: 1 })])).toBe(key([row({ added: 2 })]))
    expect(key([row({ area: 'staged', added: 1 })])).not.toBe(
      key([row({ area: 'staged', added: 2 })])
    )
    expect(key([row({ area: 'staged', added: 1, indexOid: '1111' })])).not.toBe(
      key([row({ area: 'staged', added: 1, indexOid: '2222' })])
    )
    expect(key([])).not.toBe(key([row({ area: 'untracked', status: 'untracked' })]))
    expect(quickDiffStatusKey(undefined, 'src/a.ts')).not.toBe(key([]))
  })

  it('has no baseline for a file in a submodule checked out off its gitlink', () => {
    const submodule = (commitChanged: boolean, area: GitStatusEntry['area']): GitStatusEntry =>
      row({
        path: 'lib',
        area,
        submodule: { commitChanged, trackedChanges: false, untrackedChanges: false }
      })
    expect(quickDiffStatusSkips([submodule(true, 'unstaged')], 'lib/x.ts')).toBe(true)
    expect(quickDiffStatusSkips([submodule(true, 'staged')], 'lib/x.ts')).toBe(false)
    expect(quickDiffStatusSkips([submodule(false, 'unstaged')], 'lib/x.ts')).toBe(false)
    expect(quickDiffStatusSkips([submodule(true, 'unstaged')], 'libx/y.ts')).toBe(false)
  })

  it('treats cached status as unobserved once Source Control closes or another repo is selected', () => {
    const base = {
      panelVisible: true,
      hasStatusEntries: true,
      liveScopeKey: 'local\0ws-1',
      publishedScopeKey: 'local\0ws-1',
      repos: [{ key: 'repo-1', worktreeId: 'wt-1' }],
      selectedKeys: ['repo-1'],
      worktreeId: 'wt-1'
    }
    expect(isQuickDiffStatusObserved(base)).toBe(true)
    expect(isQuickDiffStatusObserved({ ...base, panelVisible: false })).toBe(false)
    expect(
      isQuickDiffStatusObserved({ ...base, panelVisible: false, activeWorktreePolled: true })
    ).toBe(true)
    expect(
      isQuickDiffStatusObserved({
        ...base,
        panelVisible: false,
        activeWorktreePolled: true,
        statusTruncated: true
      })
    ).toBe(false)
    expect(isQuickDiffStatusObserved({ ...base, statusTruncated: true })).toBe(false)
    expect(isQuickDiffStatusObserved({ ...base, selectedKeys: ['repo-2'] })).toBe(false)
    expect(isQuickDiffStatusObserved({ ...base, publishedScopeKey: 'local\0ws-2' })).toBe(false)
    expect(isQuickDiffStatusObserved({ ...base, hasStatusEntries: false })).toBe(false)
  })
})
