import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getHistory, getHistoryRefs } from './history'

let directory: string
async function git(...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd: directory })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
async function commitAs(name: string, subject: string): Promise<void> {
  const email = `${name.toLowerCase()}@example.test`
  await git('-c', `user.name=${name}`, '-c', `user.email=${email}`, 'commit', '-qm', subject)
}
async function page(
  options: Parameters<typeof getHistory>[1]
): Promise<{ subjects: string[]; hasMore: boolean }> {
  const result = await getHistory(directory, options)
  return { subjects: result.items.map((item) => item.subject), hasMore: result.hasMore }
}
async function subjects(options: Parameters<typeof getHistory>[1]): Promise<string[]> {
  return (await page(options)).subjects
}
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-git-history-filters-'))
  await git('init', '-q')
  await git('symbolic-ref', 'HEAD', 'refs/heads/main')
  // git merge needs a committer identity even with --no-commit.
  await git('config', 'user.name', 'Test')
  await git('config', 'user.email', 'test@example.test')
  await git('config', 'commit.gpgsign', 'false')
  await git('config', 'core.hooksPath', '')
  await writeFile(join(directory, 'old.txt'), 'one\ntwo\nthree\nfour\n')
  await git('add', 'old.txt')
  await commitAs('Bob', 'add old')
  await writeFile(join(directory, 'other.txt'), 'other\n')
  await git('add', 'other.txt')
  await commitAs('Bob', 'add other')
  await git('mv', 'old.txt', 'new.txt')
  await commitAs('Alice', 'rename old to new')
  await writeFile(join(directory, 'new.txt'), 'one\ntwo\nthree\nfour\nfive\n')
  await git('add', 'new.txt')
  await commitAs('Bob', 'edit new')
  await writeFile(join(directory, 'other.txt'), 'other\nmore\n')
  await git('add', 'other.txt')
  await commitAs('Bob', 'edit other')
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('getHistoryRefs', () => {
  it('returns commit times for branches and lightweight tags but not annotated tags', async () => {
    const committedDates = ['2002-02-03T04:05:06Z', '2003-03-04T05:06:07Z'] as const
    const revisions: string[] = []
    for (const committedDate of committedDates) {
      const result = await runProcess({
        program: 'git',
        args: [
          '-c',
          'user.name=Bob',
          '-c',
          'user.email=bob@example.test',
          'commit',
          '--allow-empty',
          '-qm',
          'dated commit'
        ],
        cwd: directory,
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: '2001-01-01T00:00:00Z',
          GIT_COMMITTER_DATE: committedDate
        }
      })
      expect(result.code, result.stderr).toBe(0)
      revisions.push(await git('rev-parse', 'HEAD'))
    }
    const [tagRevision, branchRevision] = revisions
    await git('branch', 'dated-branch', branchRevision!)
    await git('tag', '--no-sign', 'dated-lightweight', tagRevision!)
    await git(
      '-c',
      'user.name=Bob',
      '-c',
      'user.email=bob@example.test',
      'tag',
      '-a',
      '--no-sign',
      '-m',
      'annotated tag',
      'dated-annotated',
      tagRevision!
    )

    expect(await getHistoryRefs(directory, 'dated-')).toStrictEqual([
      {
        id: 'refs/heads/dated-branch',
        name: 'dated-branch',
        category: 'branches',
        revision: branchRevision,
        committedAt: Date.parse(committedDates[1])
      },
      {
        id: 'refs/tags/dated-annotated',
        name: 'dated-annotated',
        category: 'tags',
        revision: tagRevision
      },
      {
        id: 'refs/tags/dated-lightweight',
        name: 'dated-lightweight',
        category: 'tags',
        revision: tagRevision,
        committedAt: Date.parse(committedDates[0])
      }
    ])
  })
})

describe('getHistory filters', () => {
  it('limits to commits touching a path, following renames only on request', async () => {
    expect(await subjects({ path: 'new.txt' })).toEqual(['edit new', 'rename old to new'])
    expect(await subjects({ path: 'new.txt', follow: true })).toEqual([
      'edit new',
      'rename old to new',
      'add old'
    ])
    expect(await subjects({ path: 'old.txt' })).toEqual(['rename old to new', 'add old'])
    // A path names one file, never a pattern.
    expect(await subjects({ path: '*.txt' })).toEqual([])
  })

  it('ignores a configured log.follow when follow is not requested', async () => {
    await git('config', 'log.follow', 'true')
    expect(await subjects({ path: 'new.txt' })).toEqual(['edit new', 'rename old to new'])
  })

  it('matches a literal filename containing a pathspec character class beside a similar name', async () => {
    await writeFile(join(directory, 'Old[1].txt'), 'one\n')
    await git('add', '-A')
    await commitAs('Bob', 'add bracket target')
    await writeFile(join(directory, 'Old1.txt'), 'similar\n')
    await git('add', '-A')
    await commitAs('Bob', 'add bracket similar')
    await writeFile(join(directory, 'Old[1].txt'), 'two\n')
    await git('add', '-A')
    await commitAs('Bob', 'edit bracket target')

    expect(await subjects({ path: 'Old[1].txt' })).toEqual([
      'edit bracket target',
      'add bracket target'
    ])
    expect(await subjects({ path: 'Old[1].txt', follow: true })).toEqual([
      'edit bracket target',
      'add bracket target'
    ])
  })

  it.skipIf(process.platform === 'win32')(
    'matches a literal filename containing a wildcard or pathspec magic beside similar names',
    async () => {
      await writeFile(join(directory, 'star*.txt'), 'one\n')
      await git('add', '-A')
      await commitAs('Bob', 'add star target')
      await writeFile(join(directory, 'starX.txt'), 'similar\n')
      await git('add', '-A')
      await commitAs('Bob', 'add star similar')
      await writeFile(join(directory, 'star*.txt'), 'two\n')
      await git('add', '-A')
      await commitAs('Bob', 'edit star target')

      expect(await subjects({ path: 'star*.txt' })).toEqual(['edit star target', 'add star target'])
      expect(await subjects({ path: 'star*.txt', follow: true })).toEqual([
        'edit star target',
        'add star target'
      ])

      const magicName = ':(glob)magic.txt'
      await writeFile(join(directory, magicName), 'one\n')
      await git('add', '-A')
      await commitAs('Bob', 'add magic target')
      await writeFile(join(directory, 'magic.txt'), 'similar\n')
      await git('add', '-A')
      await commitAs('Bob', 'add magic similar')
      await writeFile(join(directory, magicName), 'two\n')
      await git('add', '-A')
      await commitAs('Bob', 'edit magic target')

      expect(await subjects({ path: magicName })).toEqual(['edit magic target', 'add magic target'])
      expect(await subjects({ path: magicName, follow: true })).toEqual([
        'edit magic target',
        'add magic target'
      ])
    }
  )

  it('pages a followed file across its rename', async () => {
    expect(await page({ path: 'new.txt', follow: true, limit: 1 })).toEqual({
      subjects: ['edit new'],
      hasMore: true
    })
    expect(await page({ path: 'new.txt', follow: true, limit: 1, skip: 1 })).toEqual({
      subjects: ['rename old to new'],
      hasMore: true
    })
    expect(await page({ path: 'new.txt', follow: true, limit: 1, skip: 2 })).toEqual({
      subjects: ['add old'],
      hasMore: false
    })
  })

  it('keeps following past a rename by another author', async () => {
    expect(await subjects({ path: 'new.txt', follow: true, author: 'Bob' })).toEqual([
      'edit new',
      'add old'
    ])
    expect(await page({ path: 'new.txt', follow: true, author: 'Bob', limit: 1, skip: 1 })).toEqual(
      { subjects: ['add old'], hasMore: false }
    )
    expect(await subjects({ path: 'new.txt', follow: true, author: 'BOB' })).toEqual([])
  })

  it('filters by a literal author substring and pages within the filter', async () => {
    expect(await subjects({ author: '<bob@example.test>' })).toEqual([
      'edit other',
      'edit new',
      'add other',
      'add old'
    ])
    expect(await subjects({ author: 'B.b' })).toEqual([])
    expect(await page({ author: 'Bob', limit: 1, skip: 1 })).toEqual({
      subjects: ['edit new'],
      hasMore: true
    })
    expect(await page({ author: 'Alice', limit: 1 })).toEqual({
      subjects: ['rename old to new'],
      hasMore: false
    })
  })

  it('matches a whole mailmapped ident exactly, not a name that contains it', async () => {
    await git(
      '-c',
      'user.name=Jo Bob',
      '-c',
      'user.email=bob@example.test',
      'commit',
      '--allow-empty',
      '-qm',
      'jo'
    )
    await git(
      '-c',
      'user.name=Bob (old)',
      '-c',
      'user.email=old@example.test',
      'commit',
      '--allow-empty',
      '-qm',
      'old ident'
    )
    await writeFile(
      join(directory, '.mailmap'),
      'Bob <bob@example.test> Bob (old) <old@example.test>\n'
    )

    const exact = { author: 'Bob <bob@example.test>', authorExact: true }
    expect(await subjects({ author: 'Bob <bob@example.test>' })).toContain('jo')
    expect(await subjects(exact)).toEqual([
      'old ident',
      'edit other',
      'edit new',
      'add other',
      'add old'
    ])
    expect(await subjects({ ...exact, path: 'new.txt', follow: true })).toEqual([
      'edit new',
      'add old'
    ])
    // Regex characters in an ident are literal.
    expect(await subjects({ author: 'B.b <bob@example.test>', authorExact: true })).toEqual([])
  })

  it('restricts history to the ancestry path from baseRef to HEAD, excluding sibling branches', async () => {
    const base = await git('rev-parse', 'HEAD')
    await git('checkout', '-qb', 'side')
    await writeFile(join(directory, 'new.txt'), 'side\n')
    await git('add', 'new.txt')
    await commitAs('Bob', 'side edit')
    const side = await git('rev-parse', 'HEAD')

    await git('checkout', '-q', 'main')
    await writeFile(join(directory, 'new.txt'), 'main\n')
    await git('add', 'new.txt')
    await commitAs('Bob', 'main edit')
    const mainEdit = await git('rev-parse', 'HEAD')

    await git('merge', '--no-commit', '-s', 'ours', 'side')
    await writeFile(join(directory, 'new.txt'), 'merged\n')
    await git('add', 'new.txt')
    await commitAs('Bob', 'merge edit')
    const head = await git('rev-parse', 'HEAD')

    await git('checkout', '-qb', 'off', base)
    await writeFile(join(directory, 'new.txt'), 'off\n')
    await git('add', 'new.txt')
    await commitAs('Bob', 'off edit')
    const off = await git('rev-parse', 'HEAD')
    await git('checkout', '-q', 'main')

    // Without ancestryPath, mainEdit..HEAD includes side edit from the sibling branch.
    expect(
      await subjects({
        refs: 'head',
        branchOnly: true,
        branchListOnly: true,
        baseRef: mainEdit,
        ancestryPath: true,
        path: 'new.txt'
      })
    ).toEqual(['merge edit'])
    expect(
      await subjects({
        refs: [head],
        branchOnly: true,
        baseRef: side,
        ancestryPath: true,
        path: 'new.txt'
      })
    ).toEqual(['merge edit'])

    // baseRef === HEAD is an empty range with currentRef preserved (never full HEAD history).
    const atHead = await getHistory(directory, {
      refs: 'head',
      branchOnly: true,
      branchListOnly: true,
      baseRef: head,
      ancestryPath: true,
      path: 'new.txt'
    })
    expect(atHead.items).toEqual([])
    expect(atHead.currentRef?.revision).toBe(head)

    // Off-branch commits yield an empty ancestry chain both with and without path.
    expect(
      await subjects({
        refs: [head],
        branchOnly: true,
        baseRef: off,
        ancestryPath: true
      })
    ).toEqual([])
    expect(
      await subjects({
        refs: [head],
        branchOnly: true,
        baseRef: mainEdit,
        ancestryPath: true,
        limit: 1
      })
    ).toEqual(['merge edit'])
  })
})
