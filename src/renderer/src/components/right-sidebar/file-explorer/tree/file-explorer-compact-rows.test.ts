import { describe, expect, it } from 'vitest'
import type { DirCache, TreeNode } from './file-explorer-types'
import { collectFileExplorerRows } from './file-explorer-compact-rows'
import {
  createFileExplorerRowProjectionFromParts,
  getFileExplorerVisualRowPath
} from './file-explorer-row-projection'
import { getCompactChainPathsToExpand } from './use-file-explorer-compact-expansion'
import { planFileExplorerExpandedDirRestore } from './file-explorer-expanded-persistence'
import {
  createSingleFileExplorerSelection,
  updateFileExplorerSelection
} from '../selection/file-explorer-selection'

const ROOT = '/w'

function node(path: string, isDirectory: boolean): TreeNode {
  const relativePath = path.slice(ROOT.length + 1)
  return {
    name: relativePath.split('/').at(-1) ?? relativePath,
    path,
    relativePath,
    isDirectory,
    depth: relativePath.split('/').length - 1
  }
}

function listing(...children: TreeNode[]): DirCache {
  return { children }
}

// /w: a/ (only b/ inside, only c/ inside, holding x.ts and d/), z.ts
const dirCache: Record<string, DirCache> = {
  '/w': listing(node('/w/a', true), node('/w/z.ts', false)),
  '/w/a': listing(node('/w/a/b', true)),
  '/w/a/b': listing(node('/w/a/b/c', true)),
  '/w/a/b/c': listing(node('/w/a/b/c/d', true), node('/w/a/b/c/x.ts', false)),
  '/w/a/b/c/d': listing(node('/w/a/b/c/d/y.ts', false))
}

function collect(expanded: string[], hide: (row: TreeNode) => boolean = () => false) {
  return collectFileExplorerRows({
    dirCache,
    expanded: new Set(expanded),
    rootPath: ROOT,
    shouldHideRow: hide
  })
}

describe('compact folder rows', () => {
  it('merges a single-folder chain into one row at the chain head depth', () => {
    const { rows } = collect(['/w/a', '/w/a/b', '/w/a/b/c', '/w/a/b/c/d'])
    expect(rows.map((row) => [row.path, row.depth])).toEqual([
      ['/w/a/b/c', 0],
      ['/w/a/b/c/d', 1],
      ['/w/a/b/c/d/y.ts', 2],
      ['/w/a/b/c/x.ts', 1],
      ['/w/z.ts', 0]
    ])
    expect(rows[0].compactSegments?.map((segment) => segment.name)).toEqual(['a', 'b', 'c'])
    // Listed depths stay untouched in the cache for loads and file operations.
    expect(dirCache['/w/a/b/c'].children[0].depth).toBe(3)
  })

  it('takes a compact row as expanded only when its last folder is', () => {
    expect(collect(['/w/a', '/w/a/b']).rows.map((row) => row.path)).toEqual(['/w/a/b/c', '/w/z.ts'])
  })

  it('stops a chain at a folder whose visible children are not a single folder', () => {
    const hideX = (row: TreeNode): boolean => row.name === 'x.ts'
    const { rows } = collect([], hideX)
    expect(rows[0].compactSegments?.map((segment) => segment.name)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('resolves every segment to the compact row while keeping each segment its own node', () => {
    const { rows, rowsByPath } = collect(['/w/a/b/c'])
    const projection = createFileExplorerRowProjectionFromParts(rows, rowsByPath)
    expect(projection.getIndexByPath('/w/a/b')).toBe(0)
    expect(projection.getRowByPath('/w/a/b')?.path).toBe('/w/a/b')
    expect(projection.getRowsByPaths(new Set(['/w/z.ts', '/w/a'])).map((row) => row.path)).toEqual([
      '/w/a',
      '/w/z.ts'
    ])
  })

  it('extends a range from a selected middle segment by visual rows', () => {
    const { rows, rowsByPath } = collect(['/w/a/b/c'])
    const projection = createFileExplorerRowProjectionFromParts(rows, rowsByPath)
    const next = updateFileExplorerSelection(
      createSingleFileExplorerSelection('/w/a/b'),
      projection.getOrderedPaths(),
      '/w/a/b/c/x.ts',
      'range',
      (path) => getFileExplorerVisualRowPath(projection, path)
    )
    expect([...next.selectedPaths]).toEqual(['/w/a/b', '/w/a/b/c/d', '/w/a/b/c/x.ts'])
    expect(next.anchorPath).toBe('/w/a/b')
  })

  it('expands the rest of a chain opened at its first folder', () => {
    const { rows, rowsByPath } = collect(['/w/a'])
    const projection = createFileExplorerRowProjectionFromParts(rows, rowsByPath)
    expect(getCompactChainPathsToExpand(projection, new Set(['/w/a']))).toEqual([
      '/w/a/b',
      '/w/a/b/c'
    ])
    expect(getCompactChainPathsToExpand(projection, new Set())).toEqual([])
  })
})

describe('expanded folder restore', () => {
  it('expands one listed level at a time and drops folders that are gone', () => {
    const plan = planFileExplorerExpandedDirRestore({
      pending: new Set(['/w/a', '/w/a/b', '/w/gone', '/w/gone/deeper']),
      expanded: new Set(),
      rootPath: ROOT,
      dirCache,
      loadingDirPaths: new Set()
    })
    expect(plan).toEqual({ expand: ['/w/a'], drop: ['/w/gone'] })
  })

  it('waits for a parent that is still listing', () => {
    const plan = planFileExplorerExpandedDirRestore({
      pending: new Set(['/w/a/b']),
      expanded: new Set(['/w/a']),
      rootPath: ROOT,
      dirCache,
      loadingDirPaths: new Set(['/w/a'])
    })
    expect(plan).toEqual({ expand: [], drop: [] })
  })

  it('keeps folders whose parent failed to list or has no resolved host', () => {
    for (const parentListing of [
      { children: [], error: 'EIO' },
      { children: [node('/w/a/b', true)], operationOwner: { kind: 'unresolved' as const } }
    ]) {
      const plan = planFileExplorerExpandedDirRestore({
        pending: new Set(['/w/a/b']),
        expanded: new Set(['/w/a']),
        rootPath: ROOT,
        dirCache: { ...dirCache, '/w/a': parentListing },
        loadingDirPaths: new Set()
      })
      expect(plan).toEqual({ expand: [], drop: [] })
    }
  })

  it('leaves folders outside the shown root untouched', () => {
    const plan = planFileExplorerExpandedDirRestore({
      pending: new Set(['/w/a', '/w/elsewhere', '/w/a/b/c']),
      expanded: new Set(),
      rootPath: '/w/a/b',
      dirCache,
      loadingDirPaths: new Set()
    })
    expect(plan).toEqual({ expand: ['/w/a/b/c'], drop: [] })
  })

  it('starts at most the allowed number of new listings per pass', () => {
    const wide: Record<string, DirCache> = {
      '/w': listing(node('/w/p', true), node('/w/q', true), node('/w/r', true))
    }
    const plan = planFileExplorerExpandedDirRestore({
      pending: new Set(['/w/p', '/w/q', '/w/r']),
      expanded: new Set(),
      rootPath: ROOT,
      dirCache: wide,
      loadingDirPaths: new Set(),
      maxExpand: 2
    })
    expect(plan).toEqual({ expand: ['/w/p', '/w/q'], drop: [] })
  })
})
