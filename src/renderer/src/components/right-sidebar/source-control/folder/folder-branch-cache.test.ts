import { describe, expect, it } from 'vitest'
import { readFolderBranchCache, writeFolderBranchExpanded } from './folder-branch-cache'

const key = (index: number) => ({
  repoKey: `local::wt-${index}`,
  worktreeId: `wt-${index}`,
  view: 'branches'
})

describe('folder branch cache LRU', () => {
  it('evicts the least recently read entry beyond the cap', () => {
    for (let index = 0; index < 16; index += 1) {
      writeFolderBranchExpanded(key(index), new Set([`branch-${index}`]))
    }
    // Refreshing wt-0 makes wt-1 the oldest entry.
    expect(readFolderBranchCache(key(0))?.expanded).toEqual(new Set(['branch-0']))
    writeFolderBranchExpanded(key(16), new Set(['branch-16']))

    expect(readFolderBranchCache(key(1))).toBeNull()
    expect(readFolderBranchCache(key(0))).not.toBeNull()
    expect(readFolderBranchCache(key(16))).not.toBeNull()
  })
})
