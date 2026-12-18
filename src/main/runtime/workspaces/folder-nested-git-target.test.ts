import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as wslAccessGate from '../../wsl/filesystem/wsl-unc-access-gate'
import { isRawPathInsideOrEqual, resolveFolderNestedGitTarget } from './folder-nested-git-target'
import type { ResolvedWorktree } from './catalog/runtime-worktree-path-identity'
import { OrcaRuntimeService } from '../orca-runtime'
import {
  partialRuntimeStore,
  storeFolderWorkspace
} from '../construction/test-context/runtime-store-partial-fixture'
import { resolvedWorktreeRow } from './catalog/resolved-worktree-row'
import { createFolderNestedGitSelector } from '../../../shared/folder-workspaces/folder-nested-git'
import { composeWorktreeId } from '../../../shared/worktree/id'
import type { Repo } from '../../../shared/repository/repo-types'
import type { FolderWorkspace } from '../../../shared/folder-workspaces/folder-workspace-types'

const roots: string[] = []

async function makeTempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'orca-folder-nested-'))
  roots.push(root)
  return root
}

function rootWorktree(path: string): ResolvedWorktree {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: target resolution only reads these worktree identity fields.
  return {
    id: 'folder:test',
    repoId: 'folder',
    displayName: 'root',
    path
  } as unknown as ResolvedWorktree
}

async function makeGitDir(path: string, branch = 'main'): Promise<string> {
  const gitDir = join(path, '.git')
  await mkdir(join(gitDir, 'objects'), { recursive: true })
  await mkdir(join(gitDir, 'refs'), { recursive: true })
  await writeFile(join(gitDir, 'HEAD'), `ref: refs/heads/${branch}\n`)
  return gitDir
}

async function makeGitRepo(path: string, branch = 'main'): Promise<void> {
  await mkdir(path, { recursive: true })
  await makeGitDir(path, branch)
}

const parsed = (relativePath: string) => ({ folderSelector: 'folder:test', relativePath })

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('isRawPathInsideOrEqual', () => {
  it('only folds WSL UNC aliases and distro names, not the Linux directory names', () => {
    const root = String.raw`\\wsl$\Ubuntu\home\me\Workspace`
    expect(isRawPathInsideOrEqual(root, '//WSL.LOCALHOST/ubuntu/home/me/Workspace/repo')).toBe(true)
    expect(isRawPathInsideOrEqual(root, String.raw`\\wsl$\Ubuntu\home\me\workspace\repo`)).toBe(
      false
    )
    expect(isRawPathInsideOrEqual(root, '//wsl.localhost/Debian/home/me/Workspace/repo')).toBe(
      false
    )
  })
})

describe('resolveFolderNestedGitTarget', () => {
  it('resolves a dot selector only when the folder itself is a Git checkout', async () => {
    const root = await makeTempRoot()
    await makeGitRepo(root, 'topic')
    const opts = { selector: 'nested:folder%3Atest:.', parsed: parsed('.') }
    await expect(
      resolveFolderNestedGitTarget({ ...opts, root: rootWorktree(root) })
    ).resolves.toMatchObject({ id: 'nested:folder%3Atest:.', path: root, branch: 'topic' })

    const plain = join(root, 'plain')
    await mkdir(plain)
    await expect(
      resolveFolderNestedGitTarget({ ...opts, root: rootWorktree(plain) })
    ).rejects.toThrow('selector_not_found')
  })

  it('resolves a repo inside the folder root with its branch', async () => {
    const root = await makeTempRoot()
    await makeGitRepo(join(root, 'services', 'repo-beta'), 'feature/beta')

    const worktree = await resolveFolderNestedGitTarget({
      selector: 'nested:folder%3Atest:services%2Frepo-beta',
      parsed: parsed('services/repo-beta'),
      root: rootWorktree(root),
      rootHostId: 'local'
    })

    expect(worktree.path).toBe(join(root, 'services', 'repo-beta'))
    expect(worktree.branch).toBe('feature/beta')
    expect(worktree.id).toBe('nested:folder%3Atest:services%2Frepo-beta')
  })

  it.each(['..tools', 'a/..b'])('resolves a repository named %j', async (relativePath) => {
    const root = await makeTempRoot()
    const repoPath = join(root, ...relativePath.split('/'))
    await makeGitRepo(repoPath)
    const worktree = await resolveFolderNestedGitTarget({
      selector: 'nested:folder%3Atest:repo',
      parsed: parsed(relativePath),
      root: rootWorktree(root)
    })
    expect(worktree.path).toBe(repoPath)
  })

  it('refuses a direct SSH folder before resolving its path', async () => {
    const root = await makeTempRoot()
    await expect(
      resolveFolderNestedGitTarget({
        selector: 'nested:folder%3Atest:repo',
        parsed: parsed('repo'),
        root: rootWorktree(join(root, 'not-on-this-host')),
        rootHostId: 'ssh:target-1'
      })
    ).rejects.toMatchObject({ code: 'ssh_host_not_served' })
  })

  it('holds a stopped WSL folder before resolving its UNC path', async () => {
    vi.spyOn(wslAccessGate, 'assertWslUncPathRunning').mockRejectedValue(
      new wslAccessGate.WslDistroStoppedError('Ubuntu')
    )
    await expect(
      resolveFolderNestedGitTarget({
        selector: 'nested:folder%3Atest:repo',
        parsed: parsed('repo'),
        root: rootWorktree(String.raw`\\wsl.localhost\Ubuntu\mnt\c\unavailable`)
      })
    ).rejects.toMatchObject({ code: 'WSL_DISTRO_STOPPED', distro: 'Ubuntu' })
  })

  it.runIf(process.platform === 'win32')(
    'opens WSL drive mounts through the host drive',
    async () => {
      const root = await makeTempRoot()
      const match = /^([a-z]):\\(.*)$/i.exec(root)
      if (!match) {
        throw new Error(`Expected a drive-backed temporary folder: ${root}`)
      }
      const share = `\\\\wsl.localhost\\OrcaTestDistro\\mnt\\${match[1].toLowerCase()}\\${match[2]}`
      const gitDir = await makeGitDir(root, 'wsl-branch')
      await mkdir(join(root, 'repo'))
      const guestGitDir = `/mnt/${gitDir[0].toLowerCase()}${gitDir.slice(2).replace(/\\/g, '/')}`
      await writeFile(join(root, 'repo', '.git'), `gitdir: ${guestGitDir}\n`)
      vi.spyOn(wslAccessGate, 'assertWslUncPathRunning').mockResolvedValue()

      const worktree = await resolveFolderNestedGitTarget({
        selector: 'nested:folder%3Atest:repo',
        parsed: parsed('repo'),
        root: rootWorktree(share)
      })
      expect(worktree.path.toLowerCase()).toBe(join(share, 'repo').toLowerCase())
      expect(worktree.branch).toBe('wsl-branch')
    }
  )

  it.each(['../x', 'a/../b', '/etc', ''])('rejects relative path %j', async (relativePath) => {
    const root = await makeTempRoot()
    await expect(
      resolveFolderNestedGitTarget({
        selector: 'nested:folder%3Atest:bad',
        parsed: parsed(relativePath),
        root: rootWorktree(root)
      })
    ).rejects.toThrow('selector_not_found')
  })

  it('rejects a symlink that escapes the folder root', async () => {
    if (process.platform === 'win32') {
      return
    }
    const root = await makeTempRoot()
    const outside = await makeTempRoot()
    await makeGitRepo(outside)
    await symlink(outside, join(root, 'linked'), 'dir')

    await expect(
      resolveFolderNestedGitTarget({
        selector: 'nested:folder%3Atest:linked',
        parsed: parsed('linked'),
        root: rootWorktree(root)
      })
    ).rejects.toThrow('selector_not_found')
  })

  it('rejects a directory without a Git marker', async () => {
    const root = await makeTempRoot()
    await mkdir(join(root, 'plain'))

    await expect(
      resolveFolderNestedGitTarget({
        selector: 'nested:folder%3Atest:plain',
        parsed: parsed('plain'),
        root: rootWorktree(root)
      })
    ).rejects.toThrow('selector_not_found')
  })

  it('rejects a .git directory with HEAD but no object store', async () => {
    const root = await makeTempRoot()
    const repoPath = join(root, 'head-only')
    await mkdir(join(repoPath, '.git'), { recursive: true })
    await writeFile(join(repoPath, '.git', 'HEAD'), 'ref: refs/heads/main\n')

    await expect(
      resolveFolderNestedGitTarget({
        selector: 'nested:folder%3Atest:head-only',
        parsed: parsed('head-only'),
        root: rootWorktree(root)
      })
    ).rejects.toThrow('selector_not_found')
  })

  it('rejects an empty .git directory', async () => {
    const root = await makeTempRoot()
    await mkdir(join(root, 'empty-git', '.git'), { recursive: true })

    await expect(
      resolveFolderNestedGitTarget({
        selector: 'nested:folder%3Atest:empty-git',
        parsed: parsed('empty-git'),
        root: rootWorktree(root)
      })
    ).rejects.toThrow('selector_not_found')
  })

  it('rejects a bare repository', async () => {
    const root = await makeTempRoot()
    await mkdir(join(root, 'bare.git', 'objects'), { recursive: true })
    await mkdir(join(root, 'bare.git', 'refs'), { recursive: true })
    await writeFile(join(root, 'bare.git', 'HEAD'), 'ref: refs/heads/main\n')

    await expect(
      resolveFolderNestedGitTarget({
        selector: 'nested:folder%3Atest:bare.git',
        parsed: parsed('bare.git'),
        root: rootWorktree(root)
      })
    ).rejects.toThrow('selector_not_found')
  })

  it('accepts a .git file pointing at a worktree git dir', async () => {
    const root = await makeTempRoot()
    const repoPath = join(root, 'linked-worktree')
    await mkdir(repoPath, { recursive: true })
    const gitDir = join(root, 'gitdirs', 'wt')
    await mkdir(join(gitDir, 'objects'), { recursive: true })
    await mkdir(join(gitDir, 'refs'), { recursive: true })
    await writeFile(join(gitDir, 'HEAD'), 'ref: refs/heads/linked\n')
    await writeFile(join(repoPath, '.git'), 'gitdir: ../gitdirs/wt\n')

    const worktree = await resolveFolderNestedGitTarget({
      selector: 'nested:folder%3Atest:linked-worktree',
      parsed: parsed('linked-worktree'),
      root: rootWorktree(root)
    })

    expect(worktree.branch).toBe('linked')
  })

  it('accepts a linked worktree that shares objects through commondir', async () => {
    const root = await makeTempRoot()
    const repoPath = join(root, 'common-worktree')
    await mkdir(repoPath, { recursive: true })
    const commonDir = join(root, 'gitdirs', 'main')
    await mkdir(join(commonDir, 'objects'), { recursive: true })
    await mkdir(join(commonDir, 'refs'), { recursive: true })
    const gitDir = join(root, 'gitdirs', 'wt-common')
    await mkdir(gitDir, { recursive: true })
    await writeFile(join(gitDir, 'HEAD'), 'ref: refs/heads/common\n')
    await writeFile(join(gitDir, 'commondir'), '../main\n')
    await writeFile(join(repoPath, '.git'), 'gitdir: ../gitdirs/wt-common\n')

    const worktree = await resolveFolderNestedGitTarget({
      selector: 'nested:folder%3Atest:common-worktree',
      parsed: parsed('common-worktree'),
      root: rootWorktree(root)
    })

    expect(worktree.branch).toBe('common')
  })

  it('accepts a POSIX directory named like a Windows drive path', async () => {
    if (process.platform === 'win32') {
      return
    }
    const root = await makeTempRoot()
    await makeGitRepo(join(root, 'A:\\repo'))

    const worktree = await resolveFolderNestedGitTarget({
      selector: 'nested:folder%3Atest:A%3A%5Crepo',
      parsed: parsed('A:\\repo'),
      root: rootWorktree(root)
    })

    expect(worktree.path).toBe(join(root, 'A:\\repo'))
  })

  it('accepts a symlinked .git directory', async () => {
    if (process.platform === 'win32') {
      return
    }
    const root = await makeTempRoot()
    const repoPath = join(root, 'symlinked-git')
    await mkdir(repoPath, { recursive: true })
    const gitDir = join(root, 'gitdirs', 'symlinked')
    await mkdir(join(gitDir, 'objects'), { recursive: true })
    await mkdir(join(gitDir, 'refs'), { recursive: true })
    await writeFile(join(gitDir, 'HEAD'), 'ref: refs/heads/linked\n')
    await symlink(gitDir, join(repoPath, '.git'), 'dir')

    const worktree = await resolveFolderNestedGitTarget({
      selector: 'nested:folder%3Atest:symlinked-git',
      parsed: parsed('symlinked-git'),
      root: rootWorktree(root)
    })

    expect(worktree.branch).toBe('linked')
  })
})

class NestedSelectorRuntime extends OrcaRuntimeService {
  private readonly rows: ResolvedWorktree[]

  constructor(fixture: {
    repos?: Repo[]
    folders?: FolderWorkspace[]
    worktrees?: ResolvedWorktree[]
  }) {
    const repos = fixture.repos ?? []
    super(
      partialRuntimeStore({
        getRepos: () => repos,
        getRepo: (id) => repos.find((repo) => repo.id === id),
        getFolderWorkspaces: () => fixture.folders ?? [],
        getProjectGroups: () => []
      })
    )
    this.rows = fixture.worktrees ?? []
  }

  protected override async listResolvedWorktrees(): Promise<ResolvedWorktree[]> {
    return this.rows
  }

  resolveNested(selector: string): Promise<ResolvedWorktree> {
    return this.resolveFolderNestedGitSelector(selector)
  }
}

function makeRepo(id: string, root: string, kind: Repo['kind']): Repo {
  return {
    id,
    path: root,
    displayName: id,
    badgeColor: 'gray',
    addedAt: 1,
    executionHostId: 'local',
    kind
  }
}

function rowFor(repo: Repo, root: string): ResolvedWorktree {
  const row = resolvedWorktreeRow(composeWorktreeId(repo.id, root), 'local', repo, undefined)
  if (!row) {
    throw new Error('failed to build worktree row')
  }
  return row
}

describe('nested selector workspace candidate dispatch', () => {
  it('accepts a folder workspace candidate for the nested repo path', async () => {
    const root = await makeTempRoot()
    const nested = join(root, 'services', 'repo')
    await makeGitRepo(nested, 'topic')
    const runtime = new NestedSelectorRuntime({
      folders: [
        storeFolderWorkspace({
          id: 'folder-1',
          projectGroupId: 'group-1',
          folderPath: root,
          executionHostId: 'local'
        })
      ]
    })

    const resolved = await runtime.resolveNested(
      createFolderNestedGitSelector(`path:${root}`, 'services/repo')
    )

    expect(resolved.path).toBe(nested)
    expect(resolved.branch).toBe('topic')
    expect(resolved.id).toBe(createFolderNestedGitSelector(`path:${root}`, 'services/repo'))
  })

  it('accepts a folder project worktree candidate at the same root path', async () => {
    const root = await makeTempRoot()
    const nested = join(root, 'services', 'repo')
    await makeGitRepo(nested, 'folder-topic')
    const repo = makeRepo('folder-project', root, 'folder')
    const runtime = new NestedSelectorRuntime({
      repos: [repo],
      worktrees: [rowFor(repo, root)]
    })

    const resolved = await runtime.resolveNested(
      createFolderNestedGitSelector(`path:${root}`, 'services/repo')
    )

    expect(resolved.path).toBe(nested)
    expect(resolved.branch).toBe('folder-topic')
  })

  it('rejects an ordinary Git worktree candidate at the same root path', async () => {
    const root = await makeTempRoot()
    const nested = join(root, 'services', 'repo')
    await makeGitRepo(nested, 'git-topic')
    const repo = makeRepo('git-project', root, 'git')
    const runtime = new NestedSelectorRuntime({
      repos: [repo],
      worktrees: [rowFor(repo, root)]
    })

    await expect(
      runtime.resolveNested(createFolderNestedGitSelector(`path:${root}`, 'services/repo'))
    ).rejects.toThrow('selector_not_found')
  })
})
