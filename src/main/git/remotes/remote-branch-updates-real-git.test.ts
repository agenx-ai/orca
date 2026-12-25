import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as gitExecFileModule from '../command-runner/git-exec-file'
import { fetchGitBranch, pushGitCommit } from './remote-branch-updates'

let root: string
let work: string
let other: string
async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
async function commit(cwd: string, file: string, content: string): Promise<string> {
  await writeFile(join(cwd, file), content)
  await git(cwd, 'add', file)
  await git(cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.test', 'commit', '-qm', file)
  return git(cwd, 'rev-parse', 'HEAD')
}
async function clone(name: string): Promise<string> {
  const path = join(root, name)
  await git(root, 'clone', '-q', join(root, 'remote.git'), path)
  await git(path, 'config', 'commit.gpgsign', 'false')
  await git(path, 'config', 'core.hooksPath', '')
  return path
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orca-remote-branch-updates-'))
  await mkdir(join(root, 'remote.git'))
  await git(join(root, 'remote.git'), 'init', '-q', '--bare')
  await git(join(root, 'remote.git'), 'symbolic-ref', 'HEAD', 'refs/heads/main')
  work = join(root, 'work')
  await mkdir(work)
  await git(work, 'init', '-q')
  await git(work, 'symbolic-ref', 'HEAD', 'refs/heads/main')
  await git(work, 'config', 'commit.gpgsign', 'false')
  await git(work, 'config', 'core.hooksPath', '')
  await git(work, 'remote', 'add', 'origin', join(root, 'remote.git'))
  await commit(work, 'a', '1\n')
  await git(work, 'push', '-q', '-u', 'origin', 'main')
  await git(work, 'branch', 'feature')
  other = await clone('other')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

describe('fetchGitBranch', () => {
  it('fast-forwards a branch that is not checked out to its upstream', async () => {
    const remoteHead = await commit(other, 'a', '2\n')
    await git(other, 'push', '-q', 'origin', 'main')

    await fetchGitBranch(work, { remote: 'origin', remoteBranch: 'main', branch: 'feature' })

    expect(await git(work, 'rev-parse', 'feature')).toBe(remoteHead)
    expect(await git(work, 'rev-parse', 'origin/main')).toBe(remoteHead)
  })

  it('only fetches the upstream when no local branch is named', async () => {
    const before = await git(work, 'rev-parse', 'feature')
    const remoteHead = await commit(other, 'a', '2\n')
    await git(other, 'push', '-q', 'origin', 'main')

    await fetchGitBranch(work, { remote: 'origin', remoteBranch: 'main' })

    expect(await git(work, 'rev-parse', 'origin/main')).toBe(remoteHead)
    expect(await git(work, 'rev-parse', 'feature')).toBe(before)
  })

  it("reports Git's rejection when the branch cannot fast-forward", async () => {
    await git(work, 'checkout', '-q', 'feature')
    const local = await commit(work, 'b', 'local\n')
    await git(work, 'checkout', '-q', 'main')
    await commit(other, 'a', '2\n')
    await git(other, 'push', '-q', 'origin', 'main')

    await expect(
      fetchGitBranch(work, { remote: 'origin', remoteBranch: 'main', branch: 'feature' })
    ).rejects.toThrow(/\[rejected\].*main\s+-> feature.*non-fast-forward/)
    expect(await git(work, 'rev-parse', 'feature')).toBe(local)
  })

  it('refuses a local branch that does not exist instead of creating it', async () => {
    await expect(
      fetchGitBranch(work, { remote: 'origin', remoteBranch: 'main', branch: 'missing' })
    ).rejects.toThrow("there is no local branch named 'missing'")
    await expect(git(work, 'rev-parse', '--verify', 'refs/heads/missing')).rejects.toThrow()
  })

  it('refuses a branch checked out while the fetch is running', async () => {
    const before = await git(work, 'rev-parse', 'feature')
    await commit(other, 'a', '2\n')
    await git(other, 'push', '-q', 'origin', 'main')
    const original = gitExecFileModule.gitExecFileAsync
    let raced = false
    vi.spyOn(gitExecFileModule, 'gitExecFileAsync').mockImplementation(async (args, options) => {
      if (!raced && args[0] === 'fetch') {
        raced = true
        await git(work, 'worktree', 'add', '-q', join(root, 'mid-fetch-checkout'), 'feature')
      }
      return original(args, options)
    })

    await expect(
      fetchGitBranch(work, { remote: 'origin', remoteBranch: 'main', branch: 'feature' })
    ).rejects.toThrow(/refusing to fetch into branch 'refs\/heads\/feature' checked out at/)
    expect(raced).toBe(true)
    expect(await git(work, 'rev-parse', 'feature')).toBe(before)
  })

  it('refuses a branch reserved by a bisect in another worktree', async () => {
    const before = await git(work, 'rev-parse', 'feature')
    await commit(other, 'a', '2\n')
    await git(other, 'push', '-q', 'origin', 'main')
    const bisectWt = join(root, 'bisect-wt')
    await git(work, 'worktree', 'add', '-q', '--detach', bisectWt)
    const bisectAdmin = await git(bisectWt, 'rev-parse', '--absolute-git-dir')
    await writeFile(join(bisectAdmin, 'BISECT_START'), 'refs/heads/feature\n')

    await expect(
      fetchGitBranch(work, { remote: 'origin', remoteBranch: 'main', branch: 'feature' })
    ).rejects.toThrow(
      /refusing to fetch into branch 'refs\/heads\/feature' checked out at 'a worktree that is rebasing or bisecting it'/
    )
    expect(await git(work, 'rev-parse', 'feature')).toBe(before)
  })

  it('keeps a concurrent local branch update when update-ref cannot compare-and-swap', async () => {
    const before = await git(work, 'rev-parse', 'feature')
    await commit(other, 'a', '2\n')
    await git(other, 'push', '-q', 'origin', 'main')
    const external = await git(
      work,
      '-c',
      'user.name=T',
      '-c',
      'user.email=t@example.test',
      'commit-tree',
      `${before}^{tree}`,
      '-p',
      before,
      '-m',
      'external'
    )
    const original = gitExecFileModule.gitExecFileAsync
    let moved = false
    vi.spyOn(gitExecFileModule, 'gitExecFileAsync').mockImplementation(async (args, options) => {
      if (!moved && args[0] === 'update-ref' && args.includes('refs/heads/feature')) {
        moved = true
        await git(work, 'update-ref', 'refs/heads/feature', external)
      }
      return original(args, options)
    })

    await expect(
      fetchGitBranch(work, { remote: 'origin', remoteBranch: 'main', branch: 'feature' })
    ).rejects.toThrow(/cannot lock ref|is at .* but expected/)
    expect(moved).toBe(true)
    expect(await git(work, 'rev-parse', 'feature')).toBe(external)
  })

  it('refuses a branch that a worktree is rebasing', async () => {
    const before = await git(work, 'rev-parse', 'feature')
    await commit(other, 'a', '2\n')
    await git(other, 'push', '-q', 'origin', 'main')
    const gitDir = await git(work, 'rev-parse', '--absolute-git-dir')
    await mkdir(join(gitDir, 'rebase-merge'))
    await writeFile(join(gitDir, 'rebase-merge', 'head-name'), 'refs/heads/feature\n')

    await expect(
      fetchGitBranch(work, { remote: 'origin', remoteBranch: 'main', branch: 'feature' })
    ).rejects.toThrow("refusing to fetch into branch 'refs/heads/feature'")
    expect(await git(work, 'rev-parse', 'feature')).toBe(before)
  })

  it("fast-forwards a bare repository's HEAD branch, which nothing checks out", async () => {
    const bare = join(root, 'mirror.git')
    await git(root, 'clone', '-q', '--bare', join(root, 'remote.git'), bare)
    await git(bare, 'remote', 'set-url', 'origin', join(root, 'remote.git'))
    const remoteHead = await commit(other, 'a', '2\n')
    await git(other, 'push', '-q', 'origin', 'main')

    await fetchGitBranch(bare, { remote: 'origin', remoteBranch: 'main', branch: 'main' })

    expect(await git(bare, 'rev-parse', 'main')).toBe(remoteHead)
  })

  it('refuses a branch checked out in another worktree or in this one', async () => {
    const before = await git(work, 'rev-parse', 'feature')
    await git(work, 'worktree', 'add', '-q', join(root, 'feature-wt'), 'feature')
    await commit(other, 'a', '2\n')
    await git(other, 'push', '-q', 'origin', 'main')

    await expect(
      fetchGitBranch(work, { remote: 'origin', remoteBranch: 'main', branch: 'feature' })
    ).rejects.toThrow("refusing to fetch into branch 'refs/heads/feature' checked out at")
    await expect(
      fetchGitBranch(work, { remote: 'origin', remoteBranch: 'main', branch: 'main' })
    ).rejects.toThrow("refusing to fetch into branch 'refs/heads/main' checked out at")
    expect(await git(work, 'rev-parse', 'feature')).toBe(before)
  })
})

describe('pushGitCommit', () => {
  it('pushes the remote branch up to the given commit only', async () => {
    const second = await commit(work, 'a', '2\n')
    const third = await commit(work, 'a', '3\n')

    await pushGitCommit(work, { remote: 'origin', commitId: second, remoteBranch: 'main' })

    expect(await git(join(root, 'remote.git'), 'rev-parse', 'main')).toBe(second)
    expect(await git(work, 'rev-parse', 'origin/main')).toBe(second)
    expect(await git(work, 'rev-parse', 'HEAD')).toBe(third)
  })

  it('refuses a remote branch that does not exist instead of creating it', async () => {
    const head = await git(work, 'rev-parse', 'HEAD')

    await expect(
      pushGitCommit(work, { remote: 'origin', commitId: head, remoteBranch: 'missing' })
    ).rejects.toThrow('there is no remote branch origin/missing')
    await expect(
      git(join(root, 'remote.git'), 'rev-parse', '--verify', 'refs/heads/missing')
    ).rejects.toThrow()
  })

  it('refuses a remote branch deleted since the last fetch instead of recreating it', async () => {
    await git(work, 'push', '-q', 'origin', 'feature')
    await git(other, 'push', '-q', 'origin', '--delete', 'feature')
    const head = await commit(work, 'b', '1\n')

    await expect(
      pushGitCommit(work, { remote: 'origin', commitId: head, remoteBranch: 'feature' })
    ).rejects.toThrow(/stale info/)
    await expect(
      git(join(root, 'remote.git'), 'rev-parse', '--verify', 'refs/heads/feature')
    ).rejects.toThrow()
  })

  it('refuses a remote branch advanced since the last fetch', async () => {
    const tracking = await git(work, 'rev-parse', 'origin/main')
    const remoteHead = await commit(other, 'a', '2\n')
    await git(other, 'push', '-q', 'origin', 'main')
    const local = await commit(work, 'b', '1\n')
    expect(await git(work, 'rev-parse', `${local}^`, 'origin/main')).toBe(
      `${tracking}\n${tracking}`
    )

    await expect(
      pushGitCommit(work, { remote: 'origin', commitId: local, remoteBranch: 'main' })
    ).rejects.toThrow(/stale info/)
    expect(await git(join(root, 'remote.git'), 'rev-parse', 'main')).toBe(remoteHead)
  })

  it('refuses a commit that is not ahead of the remote branch', async () => {
    await commit(other, 'a', '2\n')
    await git(other, 'push', '-q', 'origin', 'main')
    await git(work, 'fetch', '-q', 'origin')
    const local = await commit(work, 'b', '1\n')

    await expect(
      pushGitCommit(work, { remote: 'origin', commitId: local, remoteBranch: 'main' })
    ).rejects.toThrow('non-fast-forward')
  })
})
