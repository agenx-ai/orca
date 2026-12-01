import type * as FsPromises from 'node:fs/promises'
import { join } from 'node:path'
import type * as NodePath from 'node:path'
import type * as AsarTransparentFs from '../../filesystem/asar-transparent-fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { listLinkedWorktreePaths } from './nested-worktree-paths'

const { lstat, readFile, readdir, realpath, stat } = vi.hoisted(() => ({
  lstat: vi.fn(),
  readFile: vi.fn(),
  readdir: vi.fn(),
  realpath: vi.fn(),
  stat: vi.fn()
}))
vi.mock('node:path', async (importOriginal) => {
  const actual = await importOriginal<typeof NodePath>()
  return { ...actual, join: actual.win32.join, dirname: actual.win32.dirname }
})
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof FsPromises>()),
  lstat,
  readFile,
  readdir,
  realpath,
  stat
}))
// Windows resolves WSL paths through the archive-lock-free realpath.
vi.mock('../../filesystem/asar-transparent-fs', async (importOriginal) => ({
  ...(await importOriginal<typeof AsarTransparentFs>()),
  realpathWithoutArchiveLock: realpath
}))

const platform = process.platform
afterEach(() => {
  Object.defineProperty(process, 'platform', { configurable: true, value: platform })
  vi.resetAllMocks()
})

describe('listLinkedWorktreePaths', () => {
  it('keeps the distro when a linked checkout on a Windows drive points back to Linux', async () => {
    Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
    const repo = String.raw`\\wsl$\Ubuntu\home\me\main`
    const admin = join(repo, '.git', 'worktrees', 'Linked')
    const drive = String.raw`C:\repo\linked`
    const markers = new Map([
      [join(admin, 'gitdir'), '/mnt/c/repo/linked/.git\n'],
      [join(drive, '.git'), 'gitdir: /home/me/main/.git/worktrees/Linked\n']
    ])
    const directory = { isDirectory: () => true }
    lstat.mockResolvedValue(directory)
    stat.mockImplementation(async (path: string) => (path === drive ? directory : null))
    readdir.mockResolvedValue([{ name: 'Linked', ...directory }])
    realpath.mockImplementation(async (path: string) => path)
    readFile.mockImplementation(async (path: string) => {
      const marker = markers.get(path)
      if (marker === undefined) {
        throw new Error(`No such pointer: ${path}`)
      }
      return marker
    })

    await expect(listLinkedWorktreePaths(repo)).resolves.toEqual([
      String.raw`\\wsl$\Ubuntu\mnt\c\repo\linked`
    ])
  })

  it('matches Linux gitdir pointers inside their WSL distro without folding the Linux path', async () => {
    Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
    const repo = String.raw`\\wsl$\Ubuntu\home\me\main`
    const admin = join(repo, '.git', 'worktrees')
    const share = String.raw`\\wsl.localhost\Ubuntu\home\me`
    const markers = new Map([
      [join(admin, 'Linked', 'gitdir'), '/home/me/linked/.git\n'],
      [join(admin, 'Stale', 'gitdir'), '/home/me/stale/.git\n'],
      [join(share, 'linked', '.git'), 'gitdir: /home/me/main/.git/worktrees/Linked\n'],
      [join(share, 'stale', '.git'), 'gitdir: /home/me/main/.git/worktrees/stale\n']
    ])
    const directory = { isDirectory: () => true }
    lstat.mockResolvedValue(directory)
    stat.mockResolvedValue(directory)
    readdir.mockResolvedValue([
      { name: 'Linked', ...directory },
      { name: 'Stale', ...directory }
    ])
    realpath.mockImplementation(async (path: string) => path)
    readFile.mockImplementation(async (path: string) => {
      const marker = markers.get(path)
      if (marker === undefined) {
        throw new Error(`No such pointer: ${String(path)}`)
      }
      return marker
    })

    await expect(listLinkedWorktreePaths(repo)).resolves.toEqual([
      String.raw`\\wsl$\Ubuntu\home\me\linked`
    ])
  })
})
