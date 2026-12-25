import { describe, expect, it } from 'vitest'
import type { GitStatusEntry } from '../../../../../../../../shared/git/status/git-status-types'
import type { GitWorktreeListEntry } from '../../../../../../../../shared/git/worktrees/git-worktree-list-entry'
import {
  catalogWorktreeRows,
  gitWorktreeRows,
  worktreeChildKinds,
  worktreeRowDescription,
  worktreesOnHost,
  worktreeUncommittedFiles
} from './worktree-rows'

const HEAD = '3f40c008da81b84e04cedebe92e1d538eb58bd18'

function entry(patch: Partial<GitWorktreeListEntry> & { path: string }): GitWorktreeListEntry {
  return {
    head: HEAD,
    branch: null,
    detached: false,
    isBare: false,
    isMainWorktree: false,
    locked: false,
    prunable: false,
    isCurrent: false,
    ...patch
  }
}

describe('gitWorktreeRows', () => {
  it('lists the current worktree first, then the main one, and drops bare entries', () => {
    const rows = gitWorktreeRows(
      [
        entry({ path: '/repo.git', isBare: true, head: '' }),
        entry({ path: '/work/main', branch: 'refs/heads/main', isMainWorktree: true }),
        entry({ path: '/work/b-detached', detached: true }),
        entry({ path: '/work/a-feature', branch: 'refs/heads/feature/a', isCurrent: true })
      ],
      null
    )
    expect(rows).toEqual([
      {
        path: '/work/a-feature',
        name: 'a-feature',
        branch: 'feature/a',
        head: HEAD,
        current: true,
        main: false,
        catalogId: null,
        checkout: true
      },
      {
        path: '/work/main',
        name: 'main',
        branch: 'main',
        head: HEAD,
        current: false,
        main: true,
        catalogId: null,
        checkout: true
      },
      {
        path: '/work/b-detached',
        name: 'b-detached',
        branch: null,
        head: HEAD,
        current: false,
        main: false,
        catalogId: null,
        checkout: true
      }
    ])
  })

  it('puts the parent checkout in place of a separate-git-dir admin path on the main entry', () => {
    const entries = [
      entry({ path: '/work/admin.git', branch: 'refs/heads/master', isMainWorktree: true }),
      entry({ path: '/work/linked', branch: 'refs/heads/feat', isCurrent: true })
    ]
    expect(gitWorktreeRows(entries, '/work/main').map((row) => [row.path, row.name])).toEqual([
      ['/work/linked', 'linked'],
      ['/work/main', 'main']
    ])
  })

  it('keeps a flagged admin directory without a parent checkout, but not as a checkout', () => {
    const entries = [
      entry({ path: '/work/admin.git', isMainWorktree: true, adminDir: true }),
      entry({ path: '/work/linked', branch: 'refs/heads/feat', isCurrent: true })
    ]
    expect(gitWorktreeRows(entries, null).map((row) => [row.path, row.checkout])).toEqual([
      ['/work/linked', true],
      ['/work/admin.git', false]
    ])
    expect(gitWorktreeRows(entries, '/work/main').map((row) => [row.path, row.checkout])).toEqual([
      ['/work/linked', true],
      ['/work/main', true]
    ])
  })

  it('keeps Git paths when the parent checkout is already listed', () => {
    const entries = [
      entry({ path: '/work/main', branch: 'refs/heads/main', isMainWorktree: true }),
      entry({ path: '/work/parent', branch: 'refs/heads/p' }),
      entry({ path: '/work/linked', branch: 'refs/heads/feat', isCurrent: true })
    ]
    expect(gitWorktreeRows(entries, '/work/parent').map((row) => row.path)).toEqual([
      '/work/linked',
      '/work/main',
      '/work/parent'
    ])
  })
})

describe('worktreesOnHost', () => {
  it('keeps the copies on the host, counting unstamped rows as local', () => {
    const rows = [
      { id: 'a', hostId: undefined },
      { id: 'b', hostId: 'ssh:box' as const },
      { id: 'c', hostId: 'local' as const }
    ]
    expect(worktreesOnHost(rows, 'local').map((row) => row.id)).toEqual(['a', 'c'])
    expect(worktreesOnHost(rows, 'ssh:box').map((row) => row.id)).toEqual(['b'])
  })
})

describe('catalogWorktreeRows', () => {
  it('names rows by display name, marks the current one and keeps catalog ids', () => {
    const rows = catalogWorktreeRows(
      [
        {
          id: 'r::/w/main',
          path: '/w/main',
          displayName: '',
          branch: 'refs/heads/main',
          head: HEAD,
          isBare: false,
          isMainWorktree: true
        },
        {
          id: 'r::/w/fix',
          path: '/w/fix',
          displayName: 'Fix login',
          branch: '',
          head: HEAD,
          isBare: false,
          isMainWorktree: false
        }
      ],
      'r::/w/fix'
    )
    expect(rows).toEqual([
      {
        path: '/w/fix',
        name: 'Fix login',
        branch: null,
        head: HEAD,
        current: true,
        main: false,
        catalogId: 'r::/w/fix',
        checkout: true
      },
      {
        path: '/w/main',
        name: 'main',
        branch: 'main',
        head: HEAD,
        current: false,
        main: true,
        catalogId: 'r::/w/main',
        checkout: true
      }
    ])
  })
})

describe('worktreeRowDescription', () => {
  const gone = (upstream: string): string => `⇄ ${upstream} (gone)`

  it('shows the branch, a change marker, its upstream and tracking counts', () => {
    expect(
      worktreeRowDescription(
        { branch: 'main', head: HEAD },
        { name: 'origin/main', ahead: 2, behind: 1 },
        true,
        gone
      )
    ).toBe('main* ⇄ origin/main  1↓ 2↑')
  })

  it('words a deleted upstream and leaves out a missing one', () => {
    expect(
      worktreeRowDescription(
        { branch: 'topic', head: HEAD },
        { name: 'origin/topic', ahead: 0, behind: 0, gone: true },
        false,
        gone
      )
    ).toBe('topic ⇄ origin/topic (gone)')
    expect(worktreeRowDescription({ branch: 'main', head: HEAD }, undefined, null, gone)).toBe(
      'main?'
    )
  })

  it('shows a short SHA for a detached worktree', () => {
    expect(worktreeRowDescription({ branch: null, head: HEAD }, undefined, false, gone)).toBe(
      '3f40c00'
    )
  })
})

describe('worktreeChildKinds', () => {
  it('lists uncommitted changes, then the branch comparison, then commits', () => {
    expect(worktreeChildKinds({ changeCount: 3, compare: true, commits: true })).toEqual([
      'changes',
      'compare',
      'commits'
    ])
  })

  it('leaves out changes for a clean worktree and the comparison when detached', () => {
    expect(worktreeChildKinds({ changeCount: 0, compare: true, commits: true })).toEqual([
      'compare',
      'commits'
    ])
    expect(worktreeChildKinds({ changeCount: 1, compare: false, commits: true })).toEqual([
      'changes',
      'commits'
    ])
  })
})

describe('worktreeUncommittedFiles', () => {
  it('lists each path once against HEAD, keeping a staged rename across later edits', () => {
    const entries: GitStatusEntry[] = [
      { path: 'src/b.ts', status: 'renamed', area: 'staged', oldPath: 'src/a.ts', added: 1 },
      { path: 'src/b.ts', status: 'modified', area: 'unstaged', added: 4 },
      { path: 'c.ts', status: 'modified', area: 'staged' },
      { path: 'c.ts', status: 'deleted', area: 'unstaged' },
      { path: 'new.txt', status: 'untracked', area: 'untracked', added: 2 }
    ]
    expect(worktreeUncommittedFiles(entries)).toEqual([
      { path: 'c.ts', status: 'deleted', area: 'unstaged', added: undefined, removed: undefined },
      { path: 'new.txt', status: 'untracked', area: 'untracked', added: 2 },
      {
        path: 'src/b.ts',
        status: 'renamed',
        area: 'staged',
        oldPath: 'src/a.ts',
        added: undefined,
        removed: undefined
      }
    ])
  })
})
