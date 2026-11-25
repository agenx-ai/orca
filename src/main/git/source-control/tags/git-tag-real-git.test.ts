import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createGitTag, deleteGitTag, listGitTags } from './git-tag'

let directory: string
async function git(...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd: directory })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-git-tag-'))
  await git('init', '-q')
  await git('symbolic-ref', 'HEAD', 'refs/heads/main')
  await git('config', 'user.name', 'Audit')
  await git('config', 'user.email', 'audit@example.test')
  await git('config', 'commit.gpgsign', 'false')
  await git('config', 'core.hooksPath', '')
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('createGitTag', () => {
  it('tags the given commit instead of HEAD', async () => {
    await writeFile(join(directory, 'file.txt'), 'base\n')
    await git('add', 'file.txt')
    await git('commit', '-qm', 'base')
    const base = await git('rev-parse', 'HEAD')
    await writeFile(join(directory, 'file.txt'), 'second\n')
    await git('commit', '-qam', 'second')

    await createGitTag(directory, 'v0', 'release zero', base)
    await createGitTag(directory, 'v0-light', undefined, base)

    expect(await git('rev-parse', 'v0^{commit}')).toBe(base)
    expect(await git('cat-file', '-t', 'v0')).toBe('tag')
    expect(await git('rev-parse', 'v0-light')).toBe(base)
    await expect(createGitTag(directory, 'v-head', undefined, 'HEAD')).rejects.toThrow(
      'Expected the full id of a commit in this repository.'
    )
  })
})

describe('listGitTags', () => {
  it('reports the tagged commit and the tag date for annotated and lightweight tags', async () => {
    await writeFile(join(directory, 'file.txt'), 'base\n')
    await git('add', 'file.txt')
    await runProcess({
      program: 'git',
      args: ['commit', '-qm', 'base'],
      cwd: directory,
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: '2024-01-02T03:04:05+08:00',
        GIT_COMMITTER_DATE: '2024-01-02T03:04:05+08:00'
      }
    })
    const head = await git('rev-parse', 'HEAD')
    await git('tag', 'light')
    await runProcess({
      program: 'git',
      args: ['tag', '-a', 'annotated', '-m', 'release'],
      cwd: directory,
      env: { ...process.env, GIT_COMMITTER_DATE: '2024-02-03T04:05:06+08:00' }
    })
    const tagObject = await git('rev-parse', 'annotated')

    expect(await listGitTags(directory)).toEqual([
      {
        name: 'annotated',
        commit: tagObject,
        message: 'release',
        target: head,
        date: '2024-02-03T04:05:06+08:00'
      },
      {
        name: 'light',
        commit: head,
        message: null,
        target: head,
        date: '2024-01-02T03:04:05+08:00'
      }
    ])
  })
})

describe('a tag named like a branch', () => {
  it('lists the bare tag name, so refs/tags/<name> and deletion address the tag', async () => {
    await writeFile(join(directory, 'file.txt'), 'base\n')
    await git('add', 'file.txt')
    await git('commit', '-qm', 'base')
    await git('tag', 'main')

    const [tag] = await listGitTags(directory)
    expect(tag?.name).toBe('main')

    await deleteGitTag(directory, 'main')
    expect(await git('tag', '--list')).toBe('')
    expect(await git('branch', '--list', 'main')).toContain('main')
  })
})
