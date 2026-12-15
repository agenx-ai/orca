import { describe, expect, it } from 'vitest'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import { branchTrackingCounts, buildBranchTree, type BranchTreeNode } from './branch-tree'

function branch(name: string): GitHistoryItemRef {
  return { id: `refs/heads/${name}`, name, category: 'branches' }
}

function shape(nodes: readonly BranchTreeNode[]): unknown[] {
  return nodes.map((node) =>
    node.kind === 'folder'
      ? { folder: node.path, children: shape(node.children) }
      : node.current
        ? `*${node.label}`
        : node.label
  )
}

describe('buildBranchTree', () => {
  it('pins the current branch under its full name and nests the rest by `/`', () => {
    const tree = buildBranchTree(
      [
        branch('main'),
        branch('feature/two'),
        branch('release'),
        branch('feature/bbb'),
        branch('fix/ui/button'),
        branch('feature/cur')
      ],
      'refs/heads/feature/cur'
    )
    expect(shape(tree)).toEqual([
      '*feature/cur',
      { folder: 'feature', children: ['two', 'bbb'] },
      { folder: 'fix', children: [{ folder: 'fix/ui', children: ['button'] }] },
      'main',
      'release'
    ])
  })

  it('keeps the given order when nothing is current', () => {
    expect(shape(buildBranchTree([branch('b'), branch('a')], null))).toEqual(['b', 'a'])
  })
})

describe('branchTrackingCounts', () => {
  it('shows behind then ahead', () => {
    expect(branchTrackingCounts({ name: 'origin/main', ahead: 1, behind: 2 })).toBe('2↓ 1↑')
    expect(branchTrackingCounts({ name: 'origin/main', ahead: 3, behind: 0 })).toBe('0↓ 3↑')
  })

  it('is empty when level, gone or untracked', () => {
    expect(branchTrackingCounts({ name: 'origin/main', ahead: 0, behind: 0 })).toBeNull()
    expect(branchTrackingCounts({ name: 'origin/x', ahead: 1, behind: 0, gone: true })).toBeNull()
    expect(branchTrackingCounts(undefined)).toBeNull()
  })
})
