import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listGitWorktreeEntries } from './git-worktree-entries'

let root: string
let main: string
async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'orca-git-worktree-list-')))
  main = join(root, 'main')
  await git(root, 'init', '-q', main)
  await git(main, 'symbolic-ref', 'HEAD', 'refs/heads/main')
  await git(main, 'config', 'user.name', 'Audit')
  await git(main, 'config', 'user.email', 'audit@example.test')
  await git(main, 'config', 'commit.gpgsign', 'false')
  await git(main, 'config', 'core.hooksPath', '')
  await git(main, 'commit', '-q', '--allow-empty', '-m', 'base')
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('listGitWorktreeEntries', () => {
  it('lists branch, detached, locked and prunable worktrees and marks the caller current', async () => {
    const feature = join(root, 'wt-feature')
    const detached = join(root, 'wt-detached')
    const gone = join(root, 'wt-gone')
    await git(main, 'worktree', 'add', '-q', '-b', 'feature', feature)
    await git(main, 'worktree', 'lock', '--reason', 'on usb drive', feature)
    await git(main, 'worktree', 'add', '-q', '--detach', detached)
    await git(main, 'worktree', 'add', '-q', '-b', 'gone', gone)
    await rm(gone, { recursive: true, force: true })
    const head = await git(main, 'rev-parse', 'HEAD')

    const entries = await listGitWorktreeEntries(detached)

    // Git prints forward slashes on Windows, where path.join uses backslashes.
    const slash = (value: string) => value.replace(/\\/g, '/')
    expect(
      entries.map(({ prunableReason: _reason, ...entry }) => ({
        ...entry,
        path: slash(entry.path)
      }))
    ).toEqual([
      {
        path: slash(main),
        head,
        branch: 'refs/heads/main',
        detached: false,
        isBare: false,
        isMainWorktree: true,
        locked: false,
        prunable: false,
        isCurrent: false
      },
      {
        path: slash(detached),
        head,
        branch: null,
        detached: true,
        isBare: false,
        isMainWorktree: false,
        locked: false,
        prunable: false,
        isCurrent: true
      },
      {
        path: slash(feature),
        head,
        branch: 'refs/heads/feature',
        detached: false,
        isBare: false,
        isMainWorktree: false,
        locked: true,
        lockReason: 'on usb drive',
        prunable: false,
        isCurrent: false
      },
      {
        path: slash(gone),
        head,
        branch: 'refs/heads/gone',
        detached: false,
        isBare: false,
        isMainWorktree: false,
        locked: false,
        prunable: true,
        isCurrent: false
      }
    ])
  })

  it('lists a real bare main entry with an empty HEAD and no branch', async () => {
    const bare = join(root, 'bare.git')
    const source = join(root, 'source')
    const linked = join(root, 'bare-linked')
    await git(root, 'init', '-q', '--bare', bare)
    await git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main')
    await git(root, 'init', '-q', source)
    await git(source, 'symbolic-ref', 'HEAD', 'refs/heads/main')
    await git(source, 'config', 'user.name', 'Audit')
    await git(source, 'config', 'user.email', 'audit@example.test')
    await git(source, 'config', 'commit.gpgsign', 'false')
    await git(source, 'config', 'core.hooksPath', '')
    await git(source, 'commit', '-q', '--allow-empty', '-m', 'base')
    await git(source, 'push', '-q', bare, 'main')
    await git(bare, 'worktree', 'add', '-q', linked, 'main')
    const head = await git(linked, 'rev-parse', 'HEAD')
    const slash = (value: string) => value.replace(/\\/g, '/')

    expect(await listGitWorktreeEntries(linked)).toEqual([
      {
        path: slash(bare),
        head: '',
        branch: null,
        detached: false,
        isBare: true,
        isMainWorktree: true,
        locked: false,
        prunable: false,
        isCurrent: false
      },
      {
        path: slash(linked),
        head,
        branch: 'refs/heads/main',
        detached: false,
        isBare: false,
        isMainWorktree: false,
        locked: false,
        prunable: false,
        isCurrent: true
      }
    ])
    expect(await listGitWorktreeEntries(bare)).toEqual([
      {
        path: slash(bare),
        head: '',
        branch: null,
        detached: false,
        isBare: true,
        isMainWorktree: true,
        locked: false,
        prunable: false,
        isCurrent: true
      },
      {
        path: slash(linked),
        head,
        branch: 'refs/heads/main',
        detached: false,
        isBare: false,
        isMainWorktree: false,
        locked: false,
        prunable: false,
        isCurrent: false
      }
    ])
  })

  it('flags a separate-git-dir main entry named by its Git directory', async () => {
    const work = join(root, 'separate')
    const gitDir = join(root, 'separate-admin.git')
    const linked = join(root, 'separate-linked')
    await git(root, 'init', '-q', `--separate-git-dir=${gitDir}`, work)
    await git(work, 'config', 'user.name', 'Audit')
    await git(work, 'config', 'user.email', 'audit@example.test')
    await git(work, 'commit', '-q', '--allow-empty', '-m', 'base')
    await git(work, 'worktree', 'add', '-q', '-b', 'linked', linked)

    const fromLinked = await listGitWorktreeEntries(linked)
    expect(fromLinked.find((entry) => entry.isMainWorktree)).toMatchObject({ adminDir: true })
    // Asked from the main checkout, the entry names that checkout.
    const fromMain = await listGitWorktreeEntries(work)
    expect(fromMain.find((entry) => entry.isMainWorktree)?.adminDir).toBeUndefined()
    // An ordinary repo's main entry is its checkout from anywhere.
    const feature = join(root, 'wt-plain')
    await git(main, 'worktree', 'add', '-q', '-b', 'plain', feature)
    const plain = await listGitWorktreeEntries(feature)
    expect(plain.find((entry) => entry.isMainWorktree)?.adminDir).toBeUndefined()
  })
})
