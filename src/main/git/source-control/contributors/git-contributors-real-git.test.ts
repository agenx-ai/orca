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
