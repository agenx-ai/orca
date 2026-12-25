// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as DirectoryListingModule from './file-explorer-directory-listing'
import type { FileExplorerDirectoryListing } from './file-explorer-directory-listing'

type HeldRead = {
  dirPath: string
  resolve: (listing: FileExplorerDirectoryListing) => void
  reject: (error: Error) => void
}
const reads = vi.hoisted(() => {
  const state: { pending: HeldRead[]; started: string[] } = { pending: [], started: [] }
  return state
})
vi.mock('./file-explorer-directory-listing', async (importOriginal) => ({
  ...(await importOriginal<typeof DirectoryListingModule>()),
  readFileExplorerDirectory: (_worktreeId: unknown, _worktreePath: unknown, dirPath: string) => {
    reads.started.push(dirPath)
    return new Promise<FileExplorerDirectoryListing>((resolve, reject) =>
      reads.pending.push({ dirPath, resolve, reject })
    )
  }
}))

import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { useFileExplorerTree } from './useFileExplorerTree'
import { useFileExplorerExpandedPersistence } from './use-file-explorer-expanded-persistence'
import { useFileExplorerTreeLoadEffects } from './use-file-explorer-tree-load-effects'
import {
  getPendingExpandedDirs,
  loadFileExplorerExpandedDirs,
  resetFileExplorerExpandedPersistenceState,
  saveFileExplorerExpandedDirs
} from './file-explorer-expanded-persistence'
import { fileExplorerTreeOwner, switchFileExplorerTree } from './file-explorer-worktree-snapshots'
import type { TreeNode } from './file-explorer-types'

const initialStoreState = useAppStore.getInitialState()
const noop = (): void => {}
const EMPTY_EXPANDED = new Set<string>()
const FOLDER_A = 'folder:folder-a'
const FOLDER_B = 'folder:folder-b'
const FOLDER_C = 'folder:folder-c'
const REPO_A = '/repoA'
const REPO_B = '/repoB'
const REPO_C = '/repoC'

type ProbeProps = { worktreeId: string; worktreePath: string }

function useExplorerProbe({ worktreeId, worktreePath }: ProbeProps) {
  const expanded = useAppStore((state) => state.expandedDirs[worktreeId] ?? EMPTY_EXPANDED)
  const tree = useFileExplorerTree(worktreePath, expanded, worktreeId)
  useFileExplorerExpandedPersistence({
    activeWorktreeId: worktreeId,
    visibleWorktreePath: worktreePath,
    displayRootPath: worktreePath,
    expanded,
    dirCache: tree.dirCache,
    loadingDirPaths: tree.loadingDirPaths
  })
  useFileExplorerTreeLoadEffects({
    workspaceKey: worktreeId,
    visibleFilesWorktreePath: worktreePath,
    displayRootPath: worktreePath,
    expanded,
    dirCache: tree.dirCache,
    loadingDirPaths: tree.loadingDirPaths,
    rootError: tree.rootError,
    isDirStale: tree.isDirStale,
    loadDir: tree.loadDir,
    refreshTree: tree.refreshTree,
    resetAndLoad: tree.resetAndLoad,
    resetSelection: noop,
    clearNameFilter: noop
  })
  return { tree, expanded }
}

function takeRead(dirPath: string): HeldRead {
  const index = reads.pending.findIndex((read) => read.dirPath === dirPath)
  if (index === -1) {
    throw new Error(`no pending read of ${dirPath}`)
  }
  return reads.pending.splice(index, 1)[0]
}

function listing(names: string[]): FileExplorerDirectoryListing {
  return {
    entries: names.map((name) => ({ name, isDirectory: !name.includes('.'), isSymlink: false })),
    operationOwner: { kind: 'local' }
  }
}

function answer(read: HeldRead, names: string[]): Promise<void> {
  return act(async () => {
    read.resolve(listing(names))
  })
}

function reject(read: HeldRead, message: string): Promise<void> {
  return act(async () => {
    read.reject(new Error(message))
  })
}

function seedFolders(): void {
  useAppStore.setState(initialStoreState, true)
  useAppStore.setState({
    settings: getDefaultSettings('/fixture-home'),
    folderWorkspaces: [
      makeFolderWorkspace({ id: 'folder-a', folderPath: REPO_A, executionHostId: 'local' }),
      makeFolderWorkspace({ id: 'folder-b', folderPath: REPO_B, executionHostId: 'local' }),
      makeFolderWorkspace({ id: 'folder-c', folderPath: REPO_C, executionHostId: 'local' })
    ],
    projectGroups: [],
    activeWorkspaceExecutionHostId: 'local'
  })
}

function clearTreeSnapshot(worktreeId: string, worktreePath: string): void {
  const owner = fileExplorerTreeOwner(worktreeId, worktreePath)
  if (owner) {
    switchFileExplorerTree(null, {}, owner)
  }
}

function clearReads(): void {
  reads.pending.length = 0
  reads.started.length = 0
}

beforeEach(() => {
  localStorage.clear()
  clearReads()
  resetFileExplorerExpandedPersistenceState()
  seedFolders()
})

afterEach(() => {
  cleanup()
  clearReads()
  resetFileExplorerExpandedPersistenceState()
  useAppStore.setState(initialStoreState, true)
  localStorage.clear()
  vi.restoreAllMocks()
})

async function expandAndVisit(
  hook: ReturnType<typeof renderHook<ReturnType<typeof useExplorerProbe>, ProbeProps>>,
  worktreeId: string,
  dirPath: string,
  children: string[],
  childrenWithSubdir: string[]
): Promise<void> {
  act(() => {
    useAppStore.getState().setDirsExpanded(worktreeId, [dirPath], true)
  })
  await vi.waitFor(() => {
    expect(reads.started).toContain(dirPath)
  })
  await answer(takeRead(dirPath), children)
  const childDir = `${dirPath}/${childrenWithSubdir[0]}`
  act(() => {
    useAppStore.getState().setDirsExpanded(worktreeId, [childDir], true)
  })
  await vi.waitFor(() => {
    expect(reads.started).toContain(childDir)
  })
  await answer(takeRead(childDir), childrenWithSubdir.slice(1))
  void hook
}

describe('expanded folder persistence with the real explorer tree', () => {
  it('saves two workspaces separately and restores each one level at a time after a restart', async () => {
    const first = renderHook((props: ProbeProps) => useExplorerProbe(props), {
      initialProps: { worktreeId: FOLDER_A, worktreePath: REPO_A }
    })
    await answer(takeRead(REPO_A), ['src', 'docs', 'a.ts'])
    await expandAndVisit(first, FOLDER_A, `${REPO_A}/src`, ['deep', 'file.ts'], ['deep', 'leaf.ts'])
    await waitFor(() => {
      expect(loadFileExplorerExpandedDirs(FOLDER_A).sort()).toEqual([
        `${REPO_A}/src`,
        `${REPO_A}/src/deep`
      ])
    })
    expect(first.result.current.expanded.has(`${REPO_A}/src/deep`)).toBe(true)
    expect(
      first.result.current.tree.dirCache[`${REPO_A}/src/deep`]?.children.map((node) => node.name)
    ).toEqual(['leaf.ts'])

    act(() => {
      useAppStore.setState({ activeWorktreeId: FOLDER_B })
      first.rerender({ worktreeId: FOLDER_B, worktreePath: REPO_B })
    })
    await answer(takeRead(REPO_B), ['lib', 'b.txt'])
    await expandAndVisit(
      first,
      FOLDER_B,
      `${REPO_B}/lib`,
      ['child', 'lib.ts'],
      ['child', 'leaf.ts']
    )
    await waitFor(() => {
      expect(loadFileExplorerExpandedDirs(FOLDER_B).sort()).toEqual([
        `${REPO_B}/lib`,
        `${REPO_B}/lib/child`
      ])
    })
    expect(loadFileExplorerExpandedDirs(FOLDER_A).sort()).toEqual([
      `${REPO_A}/src`,
      `${REPO_A}/src/deep`
    ])

    await act(async () => {
      first.unmount()
    })
    clearTreeSnapshot(FOLDER_A, REPO_A)
    clearTreeSnapshot(FOLDER_B, REPO_B)
    resetFileExplorerExpandedPersistenceState()
    seedFolders()
    clearReads()

    const second = renderHook((props: ProbeProps) => useExplorerProbe(props), {
      initialProps: { worktreeId: FOLDER_A, worktreePath: REPO_A }
    })
    expect([...(getPendingExpandedDirs(FOLDER_A) ?? [])].sort()).toEqual([
      `${REPO_A}/src`,
      `${REPO_A}/src/deep`
    ])
    expect(reads.started).toEqual([REPO_A])
    await answer(takeRead(REPO_A), ['src', 'docs', 'a.ts'])
    await vi.waitFor(() => {
      expect(reads.started).toEqual([REPO_A, `${REPO_A}/src`])
    })
    expect(second.result.current.expanded.has(`${REPO_A}/src`)).toBe(true)
    expect(second.result.current.expanded.has(`${REPO_A}/src/deep`)).toBe(false)
    await answer(takeRead(`${REPO_A}/src`), ['deep', 'file.ts'])
    await vi.waitFor(() => {
      expect(reads.started).toEqual([REPO_A, `${REPO_A}/src`, `${REPO_A}/src/deep`])
    })
    await answer(takeRead(`${REPO_A}/src/deep`), ['leaf.ts'])
    expect([...second.result.current.expanded].sort()).toEqual([
      `${REPO_A}/src`,
      `${REPO_A}/src/deep`
    ])
    expect(
      second.result.current.tree.dirCache[`${REPO_A}/src/deep`]?.children.map((node) => node.name)
    ).toEqual(['leaf.ts'])
    expect(getPendingExpandedDirs(FOLDER_A)).toBeUndefined()

    act(() => {
      useAppStore.setState({ activeWorktreeId: FOLDER_B })
      second.rerender({ worktreeId: FOLDER_B, worktreePath: REPO_B })
    })
    expect(reads.started).toEqual([REPO_A, `${REPO_A}/src`, `${REPO_A}/src/deep`, REPO_B])
    expect([...(getPendingExpandedDirs(FOLDER_B) ?? [])].sort()).toEqual([
      `${REPO_B}/lib`,
      `${REPO_B}/lib/child`
    ])
    await answer(takeRead(REPO_B), ['lib', 'b.txt'])
    await vi.waitFor(() => {
      expect(reads.started).toContain(`${REPO_B}/lib`)
    })
    expect(reads.started).not.toContain(`${REPO_B}/lib/child`)
    expect(second.result.current.expanded.has(`${REPO_B}/lib/child`)).toBe(false)
    await answer(takeRead(`${REPO_B}/lib`), ['child', 'lib.ts'])
    await vi.waitFor(() => {
      expect(reads.started).toContain(`${REPO_B}/lib/child`)
    })
    await answer(takeRead(`${REPO_B}/lib/child`), ['leaf.ts'])
    expect([...second.result.current.expanded].sort()).toEqual([
      `${REPO_B}/lib`,
      `${REPO_B}/lib/child`
    ])
    expect(
      second.result.current.tree.dirCache[`${REPO_B}/lib/child`]?.children.map((node) => node.name)
    ).toEqual(['leaf.ts'])
    expect(getPendingExpandedDirs(FOLDER_B)).toBeUndefined()
    second.unmount()
  })

  it('keeps a pending nested folder when its parent listing fails and restores it after retry', async () => {
    saveFileExplorerExpandedDirs(FOLDER_C, [`${REPO_C}/lib`, `${REPO_C}/lib/deep`])
    resetFileExplorerExpandedPersistenceState()

    const probe = renderHook((props: ProbeProps) => useExplorerProbe(props), {
      initialProps: { worktreeId: FOLDER_C, worktreePath: REPO_C }
    })
    expect([...(getPendingExpandedDirs(FOLDER_C) ?? [])].sort()).toEqual([
      `${REPO_C}/lib`,
      `${REPO_C}/lib/deep`
    ])
    await answer(takeRead(REPO_C), ['lib', 'c.txt'])
    await vi.waitFor(() => {
      expect(reads.started).toEqual([REPO_C, `${REPO_C}/lib`])
    })
    await reject(takeRead(`${REPO_C}/lib`), 'EACCES: permission denied')
    await vi.waitFor(() => {
      expect(probe.result.current.tree.dirCache[`${REPO_C}/lib`]?.error).toBeDefined()
    })
    expect([...(getPendingExpandedDirs(FOLDER_C) ?? [])]).toEqual([`${REPO_C}/lib/deep`])
    expect(probe.result.current.expanded.has(`${REPO_C}/lib/deep`)).toBe(false)
    expect(reads.started).toEqual([REPO_C, `${REPO_C}/lib`])

    act(() => {
      void probe.result.current.tree.refreshDir(`${REPO_C}/lib`)
    })
    await answer(takeRead(`${REPO_C}/lib`), ['deep', 'lib.ts'])
    await vi.waitFor(() => {
      expect(reads.started).toEqual([
        REPO_C,
        `${REPO_C}/lib`,
        `${REPO_C}/lib`,
        `${REPO_C}/lib/deep`
      ])
    })
    await answer(takeRead(`${REPO_C}/lib/deep`), ['leaf.ts'])
    expect([...probe.result.current.expanded].sort()).toEqual([
      `${REPO_C}/lib`,
      `${REPO_C}/lib/deep`
    ])
    expect(
      probe.result.current.tree.dirCache[`${REPO_C}/lib/deep`]?.children.map(
        (node: TreeNode) => node.name
      )
    ).toEqual(['leaf.ts'])
    expect(getPendingExpandedDirs(FOLDER_C)).toBeUndefined()
    await waitFor(() => {
      expect(loadFileExplorerExpandedDirs(FOLDER_C).sort()).toEqual([
        `${REPO_C}/lib`,
        `${REPO_C}/lib/deep`
      ])
    })
    probe.unmount()
  })
})
