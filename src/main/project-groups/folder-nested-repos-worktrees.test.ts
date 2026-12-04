import type * as FsPromises from 'node:fs/promises'
import type * as NodePath from 'node:path'
import type * as AsarTransparentFs from '../filesystem/asar-transparent-fs'
import { afterEach, expect, it, vi } from 'vitest'
import { listLinkedWorktreePaths } from '../git/repositories/nested-worktree-paths'
import { collectWorktreeRepos } from './folder-nested-repos'

vi.mock('node:path', async (importOriginal) => {
  const actual = await importOriginal<typeof NodePath>()
  return { ...actual, ...actual.win32 }
})
const { realpath } = vi.hoisted(() => ({
  realpath: vi.fn(async (path: string) => {
    if (path === String.raw`\\wsl$\Ubuntu\mnt\c\repo\linked`) {
      throw new Error('WSL drive mount is unavailable through UNC')
    }
    return path
  })
}))
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof FsPromises>()),
  realpath
}))
// Windows resolves WSL paths through the archive-lock-free realpath.
vi.mock('../filesystem/asar-transparent-fs', async (importOriginal) => ({
  ...(await importOriginal<typeof AsarTransparentFs>()),
  realpathWithoutArchiveLock: realpath
}))
vi.mock('../git/repositories/nested-repo-head-branch', () => ({
  isNestedGitCheckout: async () => true,
  readNestedGitBranch: async () => 'linked'
}))
vi.mock('../git/repositories/nested-worktree-paths', () => ({
  listLinkedWorktreePaths: vi.fn(async () => [])
}))

const platform = process.platform
afterEach(() => {
  Object.defineProperty(process, 'platform', { configurable: true, value: platform })
})

it.each([
  {
    label: 'rejects a Linux sibling differing only in case and accepts a UNC share alias',
    folderPath: String.raw`\\wsl$\Ubuntu\home\me\Work`,
    checkouts: [
      String.raw`\\wsl$\Ubuntu\home\me\work\outside`,
      String.raw`\\wsl.localhost\UBUNTU\home\me\Work\nested\linked`
    ],
    relativePath: 'nested/linked'
  },
  {
    label: 'opens a mounted-drive checkout through its native drive but keeps its WSL route',
    folderPath: '\\\\wsl$\\Ubuntu\\',
    checkouts: [String.raw`\\wsl$\Ubuntu\mnt\c\repo\linked`],
    relativePath: 'mnt/c/repo/linked'
  }
])('$label', async ({ folderPath, checkouts, relativePath }) => {
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
  vi.mocked(listLinkedWorktreePaths).mockResolvedValueOnce(checkouts).mockResolvedValue([])

  const parent = { relativePath: 'main', displayName: 'main', branch: 'main', depth: 1 }
  await expect(
    collectWorktreeRepos({
      folderPath,
      repos: [parent],
      limit: 5,
      maxRepos: 5,
      ignored: new Set(),
      ignoredAbsolute: new Set()
    })
  ).resolves.toEqual({
    repos: [
      parent,
      {
        relativePath,
        displayName: 'linked',
        depth: 2,
        branch: 'linked',
        isWorktree: true,
        parentRelativePath: 'main'
      }
    ],
    truncated: false
  })
})
