import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getBranchCompare } from './branch-compare'

let origin: string
let directory: string
async function gitIn(cwd: string, ...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
const git = (...args: string[]): Promise<string> => gitIn(directory, ...args)
async function commitFile(name: string, content: string, message: string): Promise<void> {
  await writeFile(join(directory, name), content)
  await git('add', name)
  await git('commit', '-qm', message)
}
beforeEach(async () => {
  origin = await mkdtemp(join(tmpdir(), 'orca-branch-compare-origin-'))
  await gitIn(origin, 'init', '-q', '--bare')
  directory = await mkdtemp(join(tmpdir(), 'orca-branch-compare-'))
  await git('init', '-q')
  await git('symbolic-ref', 'HEAD', 'refs/heads/main')
  await git('config', 'user.name', 'Audit')
  await git('config', 'user.email', 'audit@example.test')
  await git('config', 'commit.gpgsign', 'false')
  await git('config', 'core.hooksPath', '')
  await commitFile('base.txt', 'base\n', 'base')
  await git('remote', 'add', 'origin', origin)
  await git('push', '-q', 'origin', 'main')
  await git('checkout', '-qb', 'topic')
  await commitFile('topic.txt', 'topic\n', 'topic')
  await git('checkout', '-q', 'main')
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
  await rm(origin, { recursive: true, force: true })
})

describe('getBranchCompare summary refs', () => {
  it('echoes the canonical base ref verbatim so callers can match the base they passed', async () => {
    const result = await getBranchCompare(directory, 'refs/remotes/origin/main')

    expect(result.summary.baseRef).toBe('refs/remotes/origin/main')
    expect(result.summary.compareRef).toBe('main')
    expect(result.summary.status).toBe('ready')
  })

  it('echoes an explicit head ref verbatim and labels it by branch name', async () => {
    const result = await getBranchCompare(
      directory,
      'refs/remotes/origin/main',
      {},
      'refs/heads/topic'
    )

    expect(result.summary.baseRef).toBe('refs/remotes/origin/main')
    expect(result.summary.compareRef).toBe('topic')
    expect(result.summary.status).toBe('ready')
    expect(result.entries.map((entry) => entry.path)).toEqual(['topic.txt'])
  })

  it('still shortens the base ref in resolution errors', async () => {
    const result = await getBranchCompare(directory, 'refs/remotes/origin/missing')

    expect(result.summary.status).toBe('invalid-base')
    expect(result.summary.errorMessage).toContain(
      'Base ref origin/missing could not be resolved in this repository.'
    )
  })
})
