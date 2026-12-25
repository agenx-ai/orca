import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commitChanges } from './commit-changes'

let directory: string
async function git(...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd: directory })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-commit-amend-'))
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

describe('commitChanges with amend', () => {
  it('rewrites the HEAD message and folds staged changes in without adding a commit', async () => {
    await writeFile(join(directory, 'a.txt'), 'base\n')
    await git('add', 'a.txt')
    await git('commit', '-qm', 'base')
    await writeFile(join(directory, 'a.txt'), 'second\n')
    await git('commit', '-qam', 'second draft')
    await writeFile(join(directory, 'b.txt'), 'extra\n')
    await git('add', 'b.txt')

    await expect(commitChanges(directory, 'second final', { amend: true })).resolves.toEqual({
      success: true
    })

    expect(await git('rev-list', '--count', 'HEAD')).toBe('2')
    expect(await git('log', '--format=%s')).toBe('second final\nbase')
    expect(await git('ls-tree', '--name-only', 'HEAD')).toBe('a.txt\nb.txt')
    expect(await git('status', '--porcelain')).toBe('')
  })
})
