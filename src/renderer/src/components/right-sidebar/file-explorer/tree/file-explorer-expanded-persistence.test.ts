// @vitest-environment happy-dom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store/index'
import type { DirCache, TreeNode } from './file-explorer-types'
import {
  getPendingExpandedDirs,
  loadFileExplorerExpandedDirs,
  resetFileExplorerExpandedPersistenceState,
  saveFileExplorerExpandedDirs
} from './file-explorer-expanded-persistence'
import { useFileExplorerExpandedPersistence } from './use-file-explorer-expanded-persistence'

const WORKTREE_ID = 'wt-b2'
const ROOT = '/repo'
const EMPTY_EXPANDED = new Set<string>()
const EMPTY_LOADING: ReadonlySet<string> = new Set()

function dirNode(path: string, name: string, relativePath: string, depth: number): TreeNode {
  return {
    name,
    path,
    relativePath,
    isDirectory: true,
    isSymlink: false,
    depth
  }
}

function makeDirCache(entries: Record<string, TreeNode[]>): Record<string, DirCache> {
  const result: Record<string, DirCache> = {}
  for (const [dir, children] of Object.entries(entries)) {
    result[dir] = {
      children,
      operationOwner: { kind: 'local' }
    }
  }
  return result
}

function PersistenceHarness({
  dirCache,
  loadingDirPaths = EMPTY_LOADING
}: {
  dirCache: Record<string, DirCache>
  loadingDirPaths?: ReadonlySet<string>
}): null {
  const expanded = useAppStore((s) => s.expandedDirs[WORKTREE_ID]) ?? EMPTY_EXPANDED
  useFileExplorerExpandedPersistence({
    activeWorktreeId: WORKTREE_ID,
    visibleWorktreePath: ROOT,
    displayRootPath: ROOT,
    expanded,
    dirCache,
    loadingDirPaths
  })
  return null
}

describe('file explorer expanded persistence with collapseAllDirs and collapseDirSubtree', () => {
  const roots: Root[] = []

  beforeEach(() => {
    window.localStorage.clear()
    resetFileExplorerExpandedPersistenceState()
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  afterEach(async () => {
    while (roots.length > 0) {
      const root = roots.pop()
      await act(async () => {
        root?.unmount()
      })
    }
    document.body.innerHTML = ''
    window.localStorage.clear()
    resetFileExplorerExpandedPersistenceState()
  })

  it('clears pending restore dirs on collapseAllDirs while restore is in progress', async () => {
    saveFileExplorerExpandedDirs(WORKTREE_ID, ['/repo/a', '/repo/a/b', '/repo/c'])
    // Only root has loaded; /repo/a has not finished listing yet so /repo/a/b stays pending.
    const rootOnlyCache = makeDirCache({
      '/repo': [dirNode('/repo/a', 'a', 'a', 0), dirNode('/repo/c', 'c', 'c', 0)]
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(createElement(PersistenceHarness, { dirCache: rootOnlyCache }))
    })

    expect(useAppStore.getState().expandedDirs[WORKTREE_ID]).toEqual(
      new Set(['/repo/a', '/repo/c'])
    )
    expect(getPendingExpandedDirs(WORKTREE_ID)).toEqual(new Set(['/repo/a/b']))

    await act(async () => {
      useAppStore.getState().collapseAllDirs(WORKTREE_ID)
    })

    expect(useAppStore.getState().expandedDirs[WORKTREE_ID]?.size ?? 0).toBe(0)
    expect(getPendingExpandedDirs(WORKTREE_ID)).toBeUndefined()
    expect(loadFileExplorerExpandedDirs(WORKTREE_ID)).toEqual([])

    // Once /repo/a's listing arrives later, /repo/a/b must NOT be re-expanded.
    const fullCache = makeDirCache({
      '/repo': [dirNode('/repo/a', 'a', 'a', 0), dirNode('/repo/c', 'c', 'c', 0)],
      '/repo/a': [dirNode('/repo/a/b', 'b', 'a/b', 1)]
    })
    await act(async () => {
      root.render(createElement(PersistenceHarness, { dirCache: fullCache }))
    })

    expect(useAppStore.getState().expandedDirs[WORKTREE_ID]?.size ?? 0).toBe(0)
    expect(loadFileExplorerExpandedDirs(WORKTREE_ID)).toEqual([])
  })

  it('clears pending restore dirs and persisted storage on collapseAllDirs while host is offline', async () => {
    saveFileExplorerExpandedDirs(WORKTREE_ID, ['/repo/a', '/repo/a/b'])
    const offlineCache: Record<string, DirCache> = {
      '/repo': {
        children: [],
        error: 'host offline',
        operationOwner: { kind: 'unresolved' }
      }
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(createElement(PersistenceHarness, { dirCache: offlineCache }))
    })

    expect(useAppStore.getState().expandedDirs[WORKTREE_ID]?.size ?? 0).toBe(0)
    expect(getPendingExpandedDirs(WORKTREE_ID)).toEqual(new Set(['/repo/a', '/repo/a/b']))

    await act(async () => {
      useAppStore.getState().collapseAllDirs(WORKTREE_ID)
    })

    expect(getPendingExpandedDirs(WORKTREE_ID)).toBeUndefined()
    expect(loadFileExplorerExpandedDirs(WORKTREE_ID)).toEqual([])

    // When the host reconnects and listings arrive, folders remain collapsed.
    const onlineCache = makeDirCache({
      '/repo': [dirNode('/repo/a', 'a', 'a', 0)],
      '/repo/a': [dirNode('/repo/a/b', 'b', 'a/b', 1)]
    })
    await act(async () => {
      root.render(createElement(PersistenceHarness, { dirCache: onlineCache }))
    })

    expect(useAppStore.getState().expandedDirs[WORKTREE_ID]?.size ?? 0).toBe(0)
    expect(loadFileExplorerExpandedDirs(WORKTREE_ID)).toEqual([])
  })

  it('prunes only the collapsed subtree from pending restore dirs while preserving sibling pending dirs', async () => {
    saveFileExplorerExpandedDirs(WORKTREE_ID, [
      '/repo/a',
      '/repo/a/b',
      '/repo/a/b/c',
      '/repo/x',
      '/repo/x/y'
    ])
    const rootOnlyCache = makeDirCache({
      '/repo': [dirNode('/repo/a', 'a', 'a', 0), dirNode('/repo/x', 'x', 'x', 0)]
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(createElement(PersistenceHarness, { dirCache: rootOnlyCache }))
    })

    expect(useAppStore.getState().expandedDirs[WORKTREE_ID]).toEqual(
      new Set(['/repo/a', '/repo/x'])
    )
    expect(getPendingExpandedDirs(WORKTREE_ID)).toEqual(
      new Set(['/repo/a/b', '/repo/a/b/c', '/repo/x/y'])
    )

    await act(async () => {
      useAppStore.getState().collapseDirSubtree(WORKTREE_ID, '/repo/a')
    })

    expect(useAppStore.getState().expandedDirs[WORKTREE_ID]).toEqual(new Set(['/repo/x']))
    expect(getPendingExpandedDirs(WORKTREE_ID)).toEqual(new Set(['/repo/x/y']))
    expect(new Set(loadFileExplorerExpandedDirs(WORKTREE_ID))).toEqual(
      new Set(['/repo/x', '/repo/x/y'])
    )

    // When both /repo/a and /repo/x listings arrive, /repo/x/y restores while /repo/a/b does not.
    const fullCache = makeDirCache({
      '/repo': [dirNode('/repo/a', 'a', 'a', 0), dirNode('/repo/x', 'x', 'x', 0)],
      '/repo/a': [dirNode('/repo/a/b', 'b', 'a/b', 1)],
      '/repo/x': [dirNode('/repo/x/y', 'y', 'x/y', 1)]
    })
    await act(async () => {
      root.render(createElement(PersistenceHarness, { dirCache: fullCache }))
    })

    expect(useAppStore.getState().expandedDirs[WORKTREE_ID]).toEqual(
      new Set(['/repo/x', '/repo/x/y'])
    )
    expect(new Set(loadFileExplorerExpandedDirs(WORKTREE_ID))).toEqual(
      new Set(['/repo/x', '/repo/x/y'])
    )
  })
})
