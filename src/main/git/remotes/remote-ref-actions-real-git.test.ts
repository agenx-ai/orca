import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pruneGitRemote, pushGitRef } from './remote-management'

let root: string
let directory: string
let remote: string
async function gitIn(cwd: string, ...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
const git = (...args: string[]) => gitIn(directory, ...args)
let base: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orca-remote-ref-actions-'))
  directory = join(root, 'work')
  remote = join(root, 'remote.git')
  await gitIn(root, 'init', '-q', '--bare', remote)
  await gitIn(root, 'init', '-q', directory)
  await git('symbolic-ref', 'HEAD', 'refs/heads/main')
  await git('config', 'user.name', 'Audit')
  await git('config', 'user.email', 'audit@example.test')
  await git('config', 'commit.gpgsign', 'false')
  await git('config', 'core.hooksPath', '')
  await git('remote', 'add', 'origin', remote)
  await writeFile(join(directory, 'file.txt'), 'base\n')
  await git('add', 'file.txt')
  await git('commit', '-qm', 'base')
  base = await git('rev-parse', 'HEAD')
  await writeFile(join(directory, 'file.txt'), 'second\n')
  await git('commit', '-qam', 'second')
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('pushGitRef', () => {
  it('pushes a branch that is not checked out and can set its upstream', async () => {
    await git('branch', 'topic', base)

    await pushGitRef(directory, 'origin', { kind: 'branch', name: 'topic' }, true)

    expect(await gitIn(remote, 'rev-parse', 'refs/heads/topic')).toBe(base)
    expect(await gitIn(remote, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/topic')
    expect(await git('rev-parse', '--abbrev-ref', 'topic@{upstream}')).toBe('origin/topic')
  })

  it('pushes a tag without pushing the current branch', async () => {
    await git('tag', 'v1', base)

    await pushGitRef(directory, 'origin', { kind: 'tag', name: 'v1' }, false)

    expect(await gitIn(remote, 'for-each-ref', '--format=%(refname) %(objectname)')).toBe(
      `refs/tags/v1 ${base}`
    )
  })
})

describe('pushGitRef refusals', () => {
  it('rejects a ref name that would act as a refspec pattern', async () => {
    await git('branch', 'topic', base)

    await expect(
      pushGitRef(directory, 'origin', { kind: 'branch', name: 'top*' }, false)
    ).rejects.toThrow('Invalid ref name')
    expect(await gitIn(remote, 'for-each-ref', '--format=%(refname)')).toBe('')
  })

  it('pushes only to a configured remote', async () => {
    await expect(
      pushGitRef(directory, remote, { kind: 'branch', name: 'main' }, false)
    ).rejects.toThrow(`There is no remote named ${remote}.`)
    expect(await gitIn(remote, 'for-each-ref', '--format=%(refname)')).toBe('')
  })
})

describe('pruneGitRemote', () => {
  it('drops remote-tracking branches that were deleted on the remote', async () => {
    await git('push', '-q', 'origin', 'main', 'main:gone')
    await git('fetch', '-q', 'origin')
    await gitIn(remote, 'update-ref', '-d', 'refs/heads/gone')

    await pruneGitRemote(directory, 'origin')

    expect(await git('for-each-ref', '--format=%(refname)', 'refs/remotes/origin')).toBe(
      'refs/remotes/origin/main'
    )
  })
})
