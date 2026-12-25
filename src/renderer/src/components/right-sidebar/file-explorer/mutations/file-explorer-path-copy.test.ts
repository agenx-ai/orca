import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DirEntry } from '../../../../../../shared/file-listing/directory-entry'
import type { FileExplorerOperationGuard } from '../navigation/file-explorer-operation-owner'
import {
  copyFileExplorerPathToDir,
  fileExplorerCopyName,
  FileExplorerIncompleteCopyError
} from './file-explorer-path-copy'

type Kind = 'dir' | 'file' | 'link'

// One host's tree: hosts copy single files, create folders without clobbering and follow links on copy.
const host = vi.hoisted(() => ({
  entries: new Map<string, 'dir' | 'file' | 'link'>(),
  failCopyFrom: new Map<string, 'EIO' | 'EEXIST'>(),
  failDelete: false
}))

function exists(path: string): Error {
  return new Error(`EEXIST: file already exists, '${path}'`)
}

vi.mock('@/runtime/files/mutations/runtime-file-mutation-client', () => ({
  createRuntimePath: vi.fn(async (_context: unknown, path: string) => {
    if (host.entries.has(path)) {
      throw exists(path)
    }
    host.entries.set(path, 'dir')
  }),
  copyRuntimePath: vi.fn(async (_context: unknown, from: string, to: string) => {
    const failure = host.failCopyFrom.get(from)
    if (failure) {
      throw failure === 'EEXIST' ? exists(to) : new Error('EIO: i/o error')
    }
    if (host.entries.has(to)) {
      throw exists(to)
    }
    host.entries.set(to, 'file')
  }),
  deleteRuntimePath: vi.fn(async (_context: unknown, path: string) => {
    if (host.failDelete) {
      throw new Error('EBUSY')
    }
    for (const key of host.entries.keys()) {
      if (key === path || key.startsWith(`${path}/`)) {
        host.entries.delete(key)
      }
    }
  })
}))

vi.mock('@/runtime/files/metadata/runtime-file-metadata-client', () => ({
  runtimePathExists: vi.fn(async (_context: unknown, path: string) => host.entries.has(path))
}))

const route = { target: { kind: 'local' as const } }
const guard: FileExplorerOperationGuard = { route, assertCurrent: () => route }
const context = { target: route.target, worktreeId: 'wt', worktreePath: '/w' }

async function listDir(dirPath: string): Promise<DirEntry[]> {
  return [...host.entries]
    .filter(([path]) => path.slice(0, path.lastIndexOf('/')) === dirPath)
    .map(([path, kind]) => ({
      name: path.slice(path.lastIndexOf('/') + 1),
      isDirectory: kind === 'dir',
      isSymlink: kind === 'link'
    }))
}

function seed(tree: Record<string, Kind>): void {
  host.entries = new Map(Object.entries(tree))
}

function copyFolder(sourcePath: string, destDir: string, isSymlink = false) {
  return copyFileExplorerPathToDir({
    context,
    guard,
    sourcePath,
    isDirectory: true,
    isSymlink,
    destDir,
    listDir
  })
}

function pathsUnder(root: string): string[] {
  return [...host.entries.keys()].filter((path) => path.startsWith(`${root}/`)).sort()
}

describe('explorer folder copy', () => {
  beforeEach(() => {
    host.failCopyFrom = new Map()
    host.failDelete = false
  })

  it('names folder copies without splitting an extension', () => {
    expect(fileExplorerCopyName('foo.bar', true, 1)).toBe('foo.bar copy')
    expect(fileExplorerCopyName('foo.bar', true, 2)).toBe('foo.bar copy 2')
    expect(fileExplorerCopyName('foo.bar', false, 1)).toBe('foo copy.bar')
  })

  it('copies beside the source under a free name and skips links inside it', async () => {
    seed({
      '/w': 'dir',
      '/w/x': 'dir',
      '/w/x/a.ts': 'file',
      '/w/x/sub': 'dir',
      '/w/x/sub/b.ts': 'file',
      '/w/x/to-dir': 'link',
      '/w/x/sub/to-file': 'link',
      '/w/x copy': 'dir'
    })
    const outcome = await copyFolder('/w/x', '/w')
    expect(outcome).toEqual({ destination: '/w/x copy 2', skippedSymlinks: 2 })
    expect(pathsUnder('/w/x copy 2')).toEqual([
      '/w/x copy 2/a.ts',
      '/w/x copy 2/sub',
      '/w/x copy 2/sub/b.ts'
    ])
  })

  it('does not follow a linked source folder', async () => {
    seed({ '/w': 'dir', '/w/link': 'link', '/w/dest': 'dir' })
    expect(await copyFolder('/w/link', '/w/dest', true)).toEqual({
      destination: null,
      skippedSymlinks: 1
    })
    expect(pathsUnder('/w/dest')).toEqual([])
  })

  it('fails on a clashing child instead of renaming the whole copy, removing only its own copy', async () => {
    seed({ '/w': 'dir', '/w/x': 'dir', '/w/x/a.ts': 'file', '/w/dest': 'dir' })
    // Another writer claims a child path of the new copy mid-copy.
    host.failCopyFrom.set('/w/x/a.ts', 'EEXIST')
    await expect(copyFolder('/w/x', '/w/dest')).rejects.toThrow('EEXIST')
    expect(host.entries.has('/w/dest/x')).toBe(false)
    expect(host.entries.has('/w/dest/x copy')).toBe(false)
    expect(host.entries.has('/w/x/a.ts')).toBe(true)
  })

  it('names the copy it could not remove', async () => {
    seed({ '/w': 'dir', '/w/x': 'dir', '/w/x/a.ts': 'file', '/w/dest': 'dir' })
    host.failCopyFrom.set('/w/x/a.ts', 'EIO')
    host.failDelete = true
    const failure = await copyFolder('/w/x', '/w/dest').catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(FileExplorerIncompleteCopyError)
    expect(failure instanceof FileExplorerIncompleteCopyError && failure.destination).toBe(
      '/w/dest/x'
    )
  })
})
