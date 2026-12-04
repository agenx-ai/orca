import { describe, expect, it } from 'vitest'
import {
  claimFolderBranchCurrentExpansion,
  readFolderBranchCache,
  writeFolderBranchExpanded
} from './folder-branch-cache'

const key = (index: number) => ({
  repoKey: `local::wt-${index}`,
  worktreeId: `wt-${index}`,
  view: 'branches'
})

describe('folder branch cache LRU', () => {
  it('evicts the least recently read entry beyond the cap', () => {
    for (let index = 0; index < 24; index += 1) {
      writeFolderBranchExpanded(key(index), new Set([`branch-${index}`]))
    }
    // Refreshing wt-0 makes wt-1 the oldest entry.
    expect(readFolderBranchCache(key(0))?.expanded).toEqual(new Set(['branch-0']))
    writeFolderBranchExpanded(key(24), new Set(['branch-24']))

    expect(readFolderBranchCache(key(1))).toBeNull()
    expect(readFolderBranchCache(key(0))).not.toBeNull()
    expect(readFolderBranchCache(key(24))).not.toBeNull()
  })
})

describe('claimFolderBranchCurrentExpansion', () => {
  const branches = { repoKey: 'local::wt-claim', worktreeId: 'wt-claim', view: 'branches' }

  it('expands each branch the first time it is current, per repository and view', () => {
    expect(claimFolderBranchCurrentExpansion(branches, 'refs/heads/main')).toBe(true)
    // Folded by the user afterwards: remounts keep it folded.
    writeFolderBranchExpanded(branches, new Set())
    expect(claimFolderBranchCurrentExpansion(branches, 'refs/heads/main')).toBe(false)
    // Switching to another branch expands that one once.
    expect(claimFolderBranchCurrentExpansion(branches, 'refs/heads/topic')).toBe(true)
    expect(claimFolderBranchCurrentExpansion(branches, 'refs/heads/topic')).toBe(false)
    expect(
      claimFolderBranchCurrentExpansion({ ...branches, view: 'remotes' }, 'refs/heads/main')
    ).toBe(true)
    expect(
      claimFolderBranchCurrentExpansion(
        { ...branches, repoKey: 'local::wt-other' },
        'refs/heads/main'
      )
    ).toBe(true)
  })

  it('outlives the page cache: an evicted repository does not expand its branch again', () => {
    const evicted = { repoKey: 'local::wt-evicted', worktreeId: 'wt-evicted', view: 'branches' }
    writeFolderBranchExpanded(evicted, new Set(['refs/heads/main']))
    expect(claimFolderBranchCurrentExpansion(evicted, 'refs/heads/main')).toBe(true)
    for (let index = 100; index < 125; index += 1) {
      writeFolderBranchExpanded(key(index), new Set())
    }
    expect(readFolderBranchCache(evicted)).toBeNull()
    expect(claimFolderBranchCurrentExpansion(evicted, 'refs/heads/main')).toBe(false)
    expect(claimFolderBranchCurrentExpansion(evicted, 'refs/heads/next')).toBe(true)
  })
})
