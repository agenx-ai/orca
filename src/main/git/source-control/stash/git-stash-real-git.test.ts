import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyGitStash, dropGitStash, dropGitStashEntry } from './git-stash'

let directory: string
async function git(...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd: directory })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
async function stash(content: string, message: string): Promise<string> {
  await writeFile(join(directory, 'file.txt'), content)
  await git('stash', 'push', '-q', '-m', message)
  return git('rev-parse', 'stash@{0}')
}
async function stashMessages(): Promise<string[]> {
  return (await git('stash', 'list', '--format=%gs')).split('\n').filter(Boolean)
}
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-git-stash-'))
  await git('init', '-q')
  await git('symbolic-ref', 'HEAD', 'refs/heads/main')
  await git('config', 'user.name', 'Audit')
  await git('config', 'user.email', 'audit@example.test')
  await git('config', 'commit.gpgsign', 'false')
  await git('config', 'core.hooksPath', '')
  await writeFile(join(directory, 'file.txt'), 'base\n')
  await git('add', 'file.txt')
  await git('commit', '-qm', 'base')
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('stash entries named by commit', () => {
  it('drops the named entry after another stash shifted the list', async () => {
    const a = await stash('a\n', 'A')
    await stash('b\n', 'B')
    // A was stash@{1} when listed; C now sits on top, so index 1 is B.
    await stash('c\n', 'C')

    await dropGitStash(directory, 1, {}, a)

    expect(await stashMessages()).toEqual(['On main: C', 'On main: B'])
  })

  it('puts back an entry dropped at a shifted index and refuses', async () => {
    const a = await stash('a\n', 'A')
    await stash('b\n', 'B')
    await stash('c\n', 'C')

    await expect(dropGitStashEntry(directory, 1, a)).rejects.toThrow(
      'The stash list changed; refresh stashes and try again.'
    )

    expect(await stashMessages()).toEqual(['On main: B', 'On main: C', 'On main: A'])
  })

  it('pops the named entry, not the one at the given index', async () => {
    const a = await stash('a\n', 'A')
    await stash('b\n', 'B')

    await applyGitStash(directory, 0, true, {}, a)

    expect(await readFile(join(directory, 'file.txt'), 'utf8')).toBe('a\n')
    expect(await stashMessages()).toEqual(['On main: B'])
  })

  it('keeps a popped entry it cannot drop and reports it, instead of failing', async () => {
    await stash('a\n', 'A')
    const b = await stash('b\n', 'B')
    // A held ref lock makes every drop fail after the apply landed.
    await writeFile(join(directory, '.git', 'refs', 'stash.lock'), '')

    await expect(applyGitStash(directory, 0, true, {}, b)).resolves.toEqual({ stashKept: true })

    await rm(join(directory, '.git', 'refs', 'stash.lock'))
    expect(await readFile(join(directory, 'file.txt'), 'utf8')).toBe('b\n')
    expect(await stashMessages()).toEqual(['On main: B', 'On main: A'])
  })

  it('applies the named entry, not the one at the given index, and keeps the list', async () => {
    await stash('a\n', 'A')
    const b = await stash('b\n', 'B')

    await applyGitStash(directory, 1, false, {}, b)

    expect(await readFile(join(directory, 'file.txt'), 'utf8')).toBe('b\n')
    expect(await stashMessages()).toEqual(['On main: B', 'On main: A'])
  })
})
