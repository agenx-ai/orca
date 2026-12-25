import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fetchGitBranch } from './remote-branch-updates'

let root: string | null = null
let work: string
let other: string

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}

async function commit(cwd: string, file: string, content: string): Promise<string> {
  await writeFile(join(cwd, file), content)
  await git(cwd, 'add', file)
  await git(cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.test', 'commit', '-qm', file)
  return git(cwd, 'rev-parse', 'HEAD')
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orca-scm056-nonff-'))
  await mkdir(join(root, 'remote.git'))
  await git(join(root, 'remote.git'), 'init', '-q', '--bare')
  await git(join(root, 'remote.git'), 'symbolic-ref', 'HEAD', 'refs/heads/main')
  work = join(root, 'work')
  await mkdir(work)
  await git(work, 'init', '-q')
  await git(work, 'symbolic-ref', 'HEAD', 'refs/heads/main')
  await git(work, 'config', 'commit.gpgsign', 'false')
  await git(work, 'config', 'core.hooksPath', '')
  await git(work, 'remote', 'add', 'origin', join(root, 'remote.git'))
  await commit(work, 'a', '1\n')
  await git(work, 'push', '-q', '-u', 'origin', 'main')
  await git(work, 'branch', 'feature')
  await git(work, 'checkout', '-q', 'feature')
  await commit(work, 'b', 'local\n')
  await git(work, 'checkout', '-q', 'main')
  other = join(root, 'other')
  await git(root, 'clone', '-q', join(root, 'remote.git'), other)
  await git(other, 'config', 'commit.gpgsign', 'false')
  await git(other, 'config', 'core.hooksPath', '')
})

afterEach(async () => {
  if (root) {
    await rm(root, { recursive: true, force: true })
    root = null
  }
})

describe('local branch fast-forward refusal', () => {
  it('rejects a non-fast-forward pull and leaves the local branch at its own commit', async () => {
    const localFeature = await git(work, 'rev-parse', 'feature')
    const remoteMain = await commit(other, 'a', 'remote\n')
    await git(other, 'push', '-q', 'origin', 'main')

    await expect(
      fetchGitBranch(work, { remote: 'origin', remoteBranch: 'main', branch: 'feature' })
    ).rejects.toThrow(/\[rejected\].*main\s+-> feature.*non-fast-forward/)
    expect(await git(work, 'rev-parse', 'feature')).toBe(localFeature)
    expect(localFeature).not.toBe(remoteMain)
  })
})
