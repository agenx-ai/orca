import { describe, expect, it } from 'vitest'
import { readFolderBranchCache, writeFolderBranchExpanded } from './folder-branch-cache'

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
