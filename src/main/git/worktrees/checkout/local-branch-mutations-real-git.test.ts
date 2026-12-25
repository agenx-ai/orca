import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deleteLocalBranch, renameLocalBranch } from './local-branch-mutations'

let directory: string
async function git(...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd: directory })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-local-branch-mutations-'))
  await git('init', '-q')
  await git('symbolic-ref', 'HEAD', 'refs/heads/main')
  await git('config', 'user.name', 'Audit')
  await git('config', 'user.email', 'audit@example.test')
  await git('config', 'commit.gpgsign', 'false')
  await git('config', 'core.hooksPath', '')
  await writeFile(join(directory, 'file.txt'), 'base\n')
  await git('add', 'file.txt')
  await git('commit', '-qm', 'base')
  await git('checkout', '-qb', 'topic')
  await writeFile(join(directory, 'file.txt'), 'topic\n')
  await git('commit', '-qam', 'topic change')
  await git('checkout', '-q', 'main')
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('deleteLocalBranch', () => {
  it('refuses an unmerged branch without force and deletes it with force', async () => {
    await expect(deleteLocalBranch(directory, 'topic', false)).rejects.toThrow()
    expect(await git('branch', '--format=%(refname:short)')).toBe('main\ntopic')

    await deleteLocalBranch(directory, 'topic', true)

    expect(await git('branch', '--format=%(refname:short)')).toBe('main')
  })
})

describe('renameLocalBranch', () => {
  it('renames a branch that is not checked out without moving HEAD', async () => {
    const topic = await git('rev-parse', 'topic')

    expect(await renameLocalBranch(directory, 'topic', 'feature/topic')).toEqual({
      renamedCurrent: false
    })

    expect(await git('branch', '--format=%(refname:short)')).toBe('feature/topic\nmain')
    expect(await git('rev-parse', 'feature/topic')).toBe(topic)
    expect(await git('symbolic-ref', 'HEAD')).toBe('refs/heads/main')
  })

  it('reports renaming the checked-out branch so the switch is recorded', async () => {
    expect(await renameLocalBranch(directory, 'main', 'trunk')).toEqual({ renamedCurrent: true })

    expect(await git('symbolic-ref', 'HEAD')).toBe('refs/heads/trunk')
  })
})
