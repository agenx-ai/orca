import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getHistory } from '../history'
import { listGitContributors } from './git-contributors'

let directory: string
async function git(...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd: directory })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
async function commitAs(name: string, file: string): Promise<void> {
  await writeFile(join(directory, file), `${name} ${file}\n`)
  await git('add', file)
  const email = `${name.toLowerCase()}@example.test`
  await git('-c', `user.name=${name}`, '-c', `user.email=${email}`, 'commit', '-qm', file)
}
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-git-contributors-'))
  await git('init', '-q')
  await git('symbolic-ref', 'HEAD', 'refs/heads/main')
  await git('config', 'commit.gpgsign', 'false')
  await git('config', 'core.hooksPath', '')
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('listGitContributors', () => {
  it('counts commits per author on HEAD, or across all branches', async () => {
    await commitAs('Alice', 'a1')
    await commitAs('Bob', 'b1')
    await commitAs('Alice', 'a2')
    await commitAs('Alice', 'a3')
    await git('checkout', '-q', '-b', 'side')
    await commitAs('Carol', 'c1')
    await commitAs('Bob', 'b2')
    await git('checkout', '-q', 'main')

    expect(await listGitContributors(directory)).toEqual([
      { name: 'Alice', email: 'alice@example.test', commitCount: 3 },
      { name: 'Bob', email: 'bob@example.test', commitCount: 1 }
    ])
    expect(await listGitContributors(directory, 'all')).toEqual([
      { name: 'Alice', email: 'alice@example.test', commitCount: 3 },
      { name: 'Bob', email: 'bob@example.test', commitCount: 2 },
      { name: 'Carol', email: 'carol@example.test', commitCount: 1 }
    ])
  })

  it('lists nobody before the first commit', async () => {
    expect(await listGitContributors(directory)).toEqual([])
    expect(await listGitContributors(directory, 'all')).toEqual([])
  })

  it('still counts branches from an orphan checkout', async () => {
    await commitAs('Alice', 'a1')
    await git('checkout', '-q', '--orphan', 'fresh')

    expect(await listGitContributors(directory)).toEqual([])
    expect(await listGitContributors(directory, 'all')).toEqual([
      { name: 'Alice', email: 'alice@example.test', commitCount: 1 }
    ])
  })

  it('counts a unique remote-tracking branch from an orphan checkout but excludes a unique tag', async () => {
    await commitAs('Alice', 'a1')
    await commitAs('Alice', 'a2')
    const base = await git('rev-parse', 'HEAD')
    await git('checkout', '-q', '--detach', base)
    await commitAs('Remote', 'r1')
    const remoteCommit = await git('rev-parse', 'HEAD')
    await git('update-ref', 'refs/remotes/origin/remote-only', remoteCommit)
    await git('checkout', '-q', '--detach', base)
    await commitAs('Tagged', 't1')
    await git('tag', 'only-tag')
    await git('checkout', '-q', '--orphan', 'fresh')

    expect(await listGitContributors(directory)).toEqual([])
    expect(await listGitContributors(directory, 'all')).toEqual([
      { name: 'Alice', email: 'alice@example.test', commitCount: 2 },
      { name: 'Remote', email: 'remote@example.test', commitCount: 1 }
    ])
  })

  it('flags the configured user, matching email case-insensitively and through the mailmap', async () => {
    await commitAs('Alice', 'a1')
    await commitAs('Bob', 'b1')
    await git('config', 'user.name', 'Alice')
    await git('config', 'user.email', 'ALICE@example.test')

    expect(await listGitContributors(directory)).toEqual([
      { name: 'Alice', email: 'alice@example.test', commitCount: 1, current: true },
      { name: 'Bob', email: 'bob@example.test', commitCount: 1 }
    ])

    await writeFile(
      join(directory, '.mailmap'),
      'Alice Canon <alice@canon.test> <alice@example.test>\n'
    )
    expect((await listGitContributors(directory))[0]).toEqual({
      name: 'Alice Canon',
      email: 'alice@canon.test',
      commitCount: 1,
      current: true
    })

    // A configured name that no author has matches nobody, even with the same email.
    await rm(join(directory, '.mailmap'))
    await git('config', 'user.name', 'Someone Else')
    expect((await listGitContributors(directory)).some((entry) => entry.current)).toBe(false)
  })

  it('maps a configured name starting with a dash as an ident, not an option', async () => {
    await commitAs('-Dash', 'd1')
    await commitAs('Bob', 'b1')
    await git('config', 'user.name', '-Dash')
    await git('config', 'user.email', '-dash@example.test')
    await writeFile(
      join(directory, '.mailmap'),
      'Dash Canon <dash@canon.test> <-dash@example.test>\n'
    )

    expect(await listGitContributors(directory)).toEqual([
      { name: 'Bob', email: 'bob@example.test', commitCount: 1 },
      { name: 'Dash Canon', email: 'dash@canon.test', commitCount: 1, current: true }
    ])
  })

  it('counts across tags for all, as git.history lists all refs', async () => {
    await commitAs('Alice', 'a1')
    await git('checkout', '-q', '--detach')
    await commitAs('Dan', 'd1')
    await git('tag', 'only-tagged')
    await git('checkout', '-q', 'main')

    const all = await listGitContributors(directory, 'all')
    expect(all).toEqual([
      { name: 'Alice', email: 'alice@example.test', commitCount: 1 },
      { name: 'Dan', email: 'dan@example.test', commitCount: 1 }
    ])
    const dan = await getHistory(directory, {
      refs: 'all',
      author: 'Dan <dan@example.test>',
      authorExact: true
    })
    expect(dan.items.map((item) => item.subject)).toEqual(['d1'])
  })
})
