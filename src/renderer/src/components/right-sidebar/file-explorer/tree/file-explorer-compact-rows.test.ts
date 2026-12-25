// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { DirCache, TreeNode } from './file-explorer-types'
import { collectFileExplorerRows } from './file-explorer-compact-rows'
import { createFileExplorerRowProjectionFromParts } from './file-explorer-row-projection'
import { applyFileExplorerNavigation } from '../selection/file-explorer-keyboard-navigation'
import { getCompactChainPathsToExpand } from './use-file-explorer-compact-expansion'
import { useCompactFolders } from './use-compact-folders'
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

  it('extends a range from a selected middle segment across the rest of its row in tree order', () => {
    const { rows, rowsByPath } = collect(['/w/a/b/c'])
    const projection = createFileExplorerRowProjectionFromParts(rows, rowsByPath)
    const next = updateFileExplorerSelection(
      createSingleFileExplorerSelection('/w/a/b'),
      projection.getOrderedPaths(),
      '/w/a/b/c/x.ts',
      'range'
    )
    expect([...next.selectedPaths]).toEqual(['/w/a/b', '/w/a/b/c', '/w/a/b/c/d', '/w/a/b/c/x.ts'])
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

  it('compacts by default and remembers the choice after a restart', () => {
    localStorage.clear()
    const first = renderHook(useCompactFolders)
    expect(first.result.current[0]).toBe(true)
    act(() => first.result.current[1](false))
    expect(first.result.current[0]).toBe(false)
    first.unmount()
    expect(renderHook(useCompactFolders).result.current[0]).toBe(false)
    localStorage.clear()
  })

  it('lists every folder on its own row when compact folders are off', () => {
    const { rows } = collectFileExplorerRows({
      dirCache,
      expanded: new Set(['/w/a', '/w/a/b']),
      rootPath: ROOT,
      shouldHideRow: () => false,
      compactFolders: false
    })
    expect(rows.map((row) => [row.path, row.depth, row.compactSegments])).toEqual([
      ['/w/a', 0, undefined],
      ['/w/a/b', 1, undefined],
      ['/w/a/b/c', 2, undefined],
      ['/w/z.ts', 0, undefined]
    ])
  })

  it('gives the edited folder its own row, even inside a collapsed chain', () => {
    const rowsWhileEditing = (editingPath: string, expanded: string[]) =>
      collectFileExplorerRows({
        dirCache,
        expanded: new Set(expanded),
        rootPath: ROOT,
        shouldHideRow: () => false,
        editingPath
      }).rows.map((row) => [row.path, row.depth])
    expect(rowsWhileEditing('/w/a/b/c', [])).toEqual([
      ['/w/a/b', 0],
      ['/w/a/b/c', 1],
      ['/w/z.ts', 0]
    ])
    expect(rowsWhileEditing('/w/a/b', ['/w/a/b'])).toEqual([
      ['/w/a', 0],
      ['/w/a/b', 1],
      ['/w/a/b/c', 2],
      ['/w/z.ts', 0]
    ])
  })

  it('steps between the folders of a compact row with Left and Right before toggling it', () => {
    const { rows, rowsByPath } = collect([])
    const projection = createFileExplorerRowProjectionFromParts(rows, rowsByPath)
    const moveSelection = vi.fn()
    const toggleDir = vi.fn()
    const press = (key: string, selected: string): boolean =>
      applyFileExplorerNavigation(
        {
          rowProjection: projection,
          activeWorktreeId: 'wt',
          selectedNode: projection.getRowByPath(selected),
          isExpanded: () => false,
          findFocusedIndex: () => 0,
          handlers: { moveSelection, toggleDir, scrollToIndex: vi.fn(), focusRowAtIndex: vi.fn() }
        },
        new KeyboardEvent('keydown', { key })
      )
    expect(press('ArrowLeft', '/w/a/b/c')).toBe(true)
    expect(moveSelection).toHaveBeenLastCalledWith('/w/a/b', 'replace')
    expect(press('ArrowRight', '/w/a')).toBe(true)
    expect(moveSelection).toHaveBeenLastCalledWith('/w/a/b', 'replace')
    expect(toggleDir).not.toHaveBeenCalled()
    expect(press('ArrowRight', '/w/a/b/c')).toBe(true)
    expect(toggleDir).toHaveBeenCalledWith('wt', '/w/a/b/c')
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
