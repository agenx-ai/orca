import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { detectConflictOperation } from '../../source-control/mutations/git-conflict-operation'
import { mergeRef, rebaseOntoRef, resetToCommit, undoLastCommit } from './head-ref-actions'

let directory: string
async function git(...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd: directory })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
async function commit(file: string, text: string, message: string): Promise<string> {
  await writeFile(join(directory, file), text)
  await git('add', file)
  await git('commit', '-qm', message)
  return git('rev-parse', 'HEAD')
}
async function divergeOnFile(file: string): Promise<{ main: string; topic: string }> {
  await git('checkout', '-qb', 'topic')
  const topic = await commit(file, 'topic\n', 'topic change')
  await git('checkout', '-q', 'main')
  const main = await commit(file === 'file.txt' ? file : 'main.txt', 'main\n', 'main change')
  return { main, topic }
}
let base: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-head-ref-actions-'))
  await git('init', '-q')
  await git('symbolic-ref', 'HEAD', 'refs/heads/main')
  await git('config', 'user.name', 'Audit')
  await git('config', 'user.email', 'audit@example.test')
  await git('config', 'commit.gpgsign', 'false')
  await git('config', 'core.hooksPath', '')
  base = await commit('file.txt', 'base\n', 'base')
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('undoLastCommit', () => {
  it('moves the branch to the parent and keeps the commit staged', async () => {
    const head = await commit('file.txt', 'second\n', 'second')

    await undoLastCommit(directory, head)

    expect(await git('rev-parse', 'refs/heads/main')).toBe(base)
    expect(await git('symbolic-ref', 'HEAD')).toBe('refs/heads/main')
    expect(await git('status', '--porcelain')).toBe('M  file.txt')
  })

  it('undoes the root commit by leaving the branch unborn with its files staged', async () => {
    await undoLastCommit(directory, base)

    await expect(git('rev-parse', '--verify', '--quiet', 'refs/heads/main')).rejects.toThrow()
    expect(await git('symbolic-ref', 'HEAD')).toBe('refs/heads/main')
    expect(await git('status', '--porcelain')).toBe('A  file.txt')
  })

  it('refuses when HEAD is no longer the commit the caller saw', async () => {
    const stale = await commit('file.txt', 'second\n', 'second')
    const head = await commit('file.txt', 'third\n', 'third')

    await expect(undoLastCommit(directory, stale)).rejects.toThrow(
      'Only the most recent commit can be undone'
    )
    expect(await git('rev-parse', 'HEAD')).toBe(head)
  })
})

describe('resetToCommit', () => {
  beforeEach(async () => {
    await commit('file.txt', 'second\n', 'second')
    await writeFile(join(directory, 'file.txt'), 'dirty\n')
  })

  it('soft keeps index and working tree', async () => {
    await resetToCommit(directory, base, 'soft')
    expect(await git('rev-parse', 'HEAD')).toBe(base)
    expect(await git('status', '--porcelain')).toBe('MM file.txt')
  })

  it('mixed resets the index but keeps the working tree', async () => {
    await resetToCommit(directory, base, 'mixed')
    expect(await git('rev-parse', 'HEAD')).toBe(base)
    expect(await git('status', '--porcelain')).toBe('M file.txt')
  })

  it('hard discards index and working tree changes', async () => {
    await resetToCommit(directory, base, 'hard')
    expect(await git('rev-parse', 'HEAD')).toBe(base)
    expect(await git('status', '--porcelain')).toBe('')
    expect(await readFile(join(directory, 'file.txt'), 'utf8')).toBe('base\n')
  })

  it('accepts only the exact full id of a commit', async () => {
    await expect(resetToCommit(directory, base.slice(0, 12), 'hard')).rejects.toThrow(
      'Expected the full id of a commit in this repository.'
    )
    expect(await readFile(join(directory, 'file.txt'), 'utf8')).toBe('dirty\n')
  })
})

describe('merge and rebase', () => {
  it('merges a branch into the current branch with a merge commit', async () => {
    const { main, topic } = await divergeOnFile('topic.txt')

    const result = await mergeRef(directory, 'topic')

    const head = await git('rev-parse', 'HEAD')
    expect(result).toEqual({ outcome: 'landed', commitId: head, branch: 'main' })
    expect(await git('show', '--no-patch', '--format=%P', 'HEAD')).toBe(`${main} ${topic}`)
    expect(await git('status', '--porcelain')).toBe('')
  })

  it('reports a merge that stops on conflicts as conflicted and leaves it in progress', async () => {
    await divergeOnFile('file.txt')

    expect(await mergeRef(directory, 'topic')).toEqual({ outcome: 'conflicted' })

    expect(await detectConflictOperation(directory)).toBe('merge')
    expect(await git('diff', '--name-only', '--diff-filter=U')).toBe('file.txt')
  })

  it('refuses a merge that would overwrite local changes and leaves them alone', async () => {
    const { main } = await divergeOnFile('topic.txt')
    await writeFile(join(directory, 'topic.txt'), 'local\n')

    expect(await mergeRef(directory, 'topic')).toEqual({
      outcome: 'refused',
      message: 'Commit or stash your changes, then try again.'
    })
    expect(await git('rev-parse', 'HEAD')).toBe(main)
    expect(await readFile(join(directory, 'topic.txt'), 'utf8')).toBe('local\n')
  })

  it('rebases the current branch onto another branch without fetching', async () => {
    const { main } = await divergeOnFile('topic.txt')
    await git('checkout', '-q', 'topic')

    const result = await rebaseOntoRef(directory, 'main')

    expect(result).toMatchObject({ outcome: 'landed', branch: 'topic' })
    expect(await git('rev-parse', 'HEAD~1')).toBe(main)
    expect(await git('show', 'HEAD:topic.txt')).toBe('topic')
  })

  it('reports a rebase that stops on conflicts as conflicted and leaves it in progress', async () => {
    await divergeOnFile('file.txt')
    await git('checkout', '-q', 'topic')

    expect(await rebaseOntoRef(directory, 'main')).toEqual({ outcome: 'conflicted' })

    expect(await detectConflictOperation(directory)).toBe('rebase')
    expect(await git('diff', '--name-only', '--diff-filter=U')).toBe('file.txt')
  })

  it('refuses a rebase while the checkout has unstaged changes', async () => {
    await divergeOnFile('topic.txt')
    await git('checkout', '-q', 'topic')
    const topic = await git('rev-parse', 'HEAD')
    await writeFile(join(directory, 'file.txt'), 'local\n')

    expect(await rebaseOntoRef(directory, 'main')).toEqual({
      outcome: 'refused',
      message: 'Commit or stash your changes, then try again.'
    })
    expect(await git('rev-parse', 'HEAD')).toBe(topic)
  })

  it('refuses to start a rebase or reset while a merge is in progress', async () => {
    const { main } = await divergeOnFile('file.txt')
    await expect(git('merge', 'topic')).rejects.toThrow()

    expect(await rebaseOntoRef(directory, 'topic')).toEqual({
      outcome: 'refused',
      message: 'Finish or abort the merge in progress before trying again.'
    })
    await expect(resetToCommit(directory, base, 'soft')).rejects.toThrow(
      'Finish or abort the merge in progress before trying again.'
    )
    expect(await git('rev-parse', 'HEAD')).toBe(main)
  })
})
