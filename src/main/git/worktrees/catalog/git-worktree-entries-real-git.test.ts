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
})
