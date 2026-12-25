import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyGitStash,
  createGitStash,
  dropGitStash,
  dropGitStashEntry,
  dropGitStashes,
  listGitStashes
} from './git-stash'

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

describe('listGitStashes', () => {
  it('returns the third parent only for stashes with untracked files', async () => {
    await writeFile(join(directory, 'untracked.txt'), 'untracked\n')
    await git('stash', 'push', '-q', '-u', '-m', 'with untracked')
    const withUntracked = await git('rev-parse', 'stash@{0}')
    const untrackedCommit = await git('rev-parse', `${withUntracked}^3`)
    const ordinary = await stash('ordinary\n', 'ordinary')

    const entries = await listGitStashes(directory)
    expect(
      entries.map(({ selector, commit, untrackedCommit: untracked }) => ({
        selector,
        commit,
        untrackedCommit: untracked
      }))
    ).toEqual([
      { selector: 'stash@{0}', commit: ordinary, untrackedCommit: null },
      { selector: 'stash@{1}', commit: withUntracked, untrackedCommit }
    ])
  })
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

  it('reports the wrongly dropped OID and a recovery command when putting it back fails', async () => {
    const a = await stash('a\n', 'A')
    const b = await stash('b\n', 'B')
    await stash('c\n', 'C')
    await git('config', 'core.hooksPath', '.git/hooks')
    await writeFile(
      join(directory, '.git', 'hooks', 'reference-transaction'),
      [
        '#!/bin/sh',
        'state="$1"',
        'while read oldoid newoid ref; do',
        '  if [ "$ref" = "refs/stash" ] && [ "$state" = "prepared" ] && ' +
          '[ "$oldoid" = "0000000000000000000000000000000000000000" ]; then',
        '    exit 1',
        '  fi',
        'done',
        'exit 0',
        ''
      ].join('\n'),
      { mode: 0o755 }
    )

    let thrown: unknown
    try {
      await dropGitStashEntry(directory, 1, a)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(Error)
    const message = thrown instanceof Error ? thrown.message : ''
    expect(message).toContain(
      'The stash list changed and another stash entry was dropped by mistake; restoring it failed'
    )
    expect(message).toContain(b)
    expect(message).toContain(`Recover it with: git stash store -m "restored" ${b}`)
    expect(message).not.toContain(`git stash store -m "restored" ${a}`)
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

describe('dropGitStashes', () => {
  it('drops the listed entries and keeps one pushed after they were listed', async () => {
    const a = await stash('a\n', 'A')
    const b = await stash('b\n', 'B')
    await stash('c\n', 'C')

    await expect(dropGitStashes(directory, [a, b])).resolves.toEqual({ dropped: 2 })

    expect(await stashMessages()).toEqual(['On main: C'])
  })

  it('drops a commit only as many times as it was listed', async () => {
    const a = await stash('a\n', 'A')
    await stash('b\n', 'B')
    // A was listed once; storing it again after the confirmation keeps the new entry.
    await git('stash', 'store', '-m', 'A again', a)

    await expect(dropGitStashes(directory, [a])).resolves.toEqual({ dropped: 1 })
    expect(await stashMessages()).toEqual(['A again', 'On main: B'])

    await stash('c\n', 'C')
    await git('stash', 'store', '-m', 'A third', a)
    await expect(dropGitStashes(directory, [a, a])).resolves.toEqual({ dropped: 2 })
    expect(await stashMessages()).toEqual(['On main: C', 'On main: B'])
  })

  it('skips entries already dropped elsewhere', async () => {
    const a = await stash('a\n', 'A')
    const b = await stash('b\n', 'B')
    await git('stash', 'drop', '-q', 'stash@{0}')

    await expect(dropGitStashes(directory, [a, b])).resolves.toEqual({ dropped: 1 })

    expect(await stashMessages()).toEqual([])
  })
})

describe('createGitStash staged', () => {
  async function stagedAndUnstaged(): Promise<void> {
    await writeFile(join(directory, 'file.txt'), 'staged\n')
    await git('add', 'file.txt')
    await writeFile(join(directory, 'other.txt'), 'untracked\n')
  }
  async function gitSupportsStagedStash(): Promise<boolean> {
    const [major, minor] = (/\d+\.\d+/.exec(await git('--version'))?.[0] ?? '0.0')
      .split('.')
      .map(Number)
    return major > 2 || (major === 2 && minor >= 35)
  }

  it('stashes only the staged changes, or says the host Git is too old', async () => {
    await stagedAndUnstaged()

    if (await gitSupportsStagedStash()) {
      await createGitStash(directory, { staged: true, message: 'S' })
      expect(await stashMessages()).toEqual(['On main: S'])
      expect(await git('diff', '--cached', '--name-only')).toBe('')
      expect(await readFile(join(directory, 'file.txt'), 'utf8')).toBe('base\n')
      expect(await readFile(join(directory, 'other.txt'), 'utf8')).toBe('untracked\n')
    } else {
      await expect(createGitStash(directory, { staged: true })).rejects.toThrow(
        /^Stash Staged needs Git 2\.35 or later; this host has Git \d+\.\d+/
      )
      expect(await stashMessages()).toEqual([])
      expect(await git('diff', '--cached', '--name-only')).toBe('file.txt')
    }
  })
})
