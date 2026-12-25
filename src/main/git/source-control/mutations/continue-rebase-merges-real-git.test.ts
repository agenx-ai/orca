import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { detectConflictOperation } from './git-conflict-operation'
import { continueRebase } from './rebase-continue'

/**
 * topic merges side (both edit file.txt); main gains an unrelated commit to rebase onto. With
 * `conflictingPick`, topic's own commit and main also both edit pick.txt, so the rebase stops on
 * that pick before it replays the merge.
 */
function createRebaseMergesRepo(tempPaths: string[], { conflictingPick = false } = {}) {
  const repoPath = mkdtempSync(join(tmpdir(), 'orca-continue-rebase-merges-'))
  tempPaths.push(repoPath)
  const git = (...args: string[]): string =>
    execFileSync('git', args, {
      cwd: repoPath,
      encoding: 'utf8',
      env: { ...process.env, GIT_EDITOR: 'true', GIT_CONFIG_NOSYSTEM: '1', HOME: repoPath },
      stdio: ['ignore', 'pipe', 'pipe']
    })
  const write = (file: string, text: string) => writeFileSync(join(repoPath, file), text)
  git('init', '--quiet', '-b', 'main')
  git('config', 'user.name', 'Orca Test')
  git('config', 'user.email', 'orca@example.test')
  git('config', 'commit.gpgSign', 'false')
  git('config', 'core.hooksPath', '.git/no-hooks')
  git('config', 'merge.conflictStyle', 'merge')
  write('file.txt', 'base\n')
  write('pick.txt', 'base\n')
  git('add', '.')
  git('commit', '--quiet', '-m', 'base')
  git('checkout', '--quiet', '-b', 'topic')
  write('file.txt', 'topic\n')
  if (conflictingPick) {
    write('pick.txt', 'topic\n')
  }
  git('commit', '--quiet', '-am', 'topic change')
  git('checkout', '--quiet', '-b', 'side', 'topic~1')
  write('file.txt', 'side\n')
  git('commit', '--quiet', '-am', 'side change')
  git('checkout', '--quiet', 'topic')
  expect(() => git('merge', '--quiet', 'side')).toThrow()
  write('file.txt', 'merged\n')
  git('add', 'file.txt')
  git('commit', '--quiet', '-m', 'merge side')
  git('checkout', '--quiet', 'main')
  write('other.txt', 'main\n')
  if (conflictingPick) {
    write('pick.txt', 'main\n')
  }
  git('add', '.')
  git('commit', '--quiet', '-m', 'main other')
  git('checkout', '--quiet', 'topic')
  return { repoPath, git, write }
}

describe('continueRebase stopped on a merge replayed by --rebase-merges', () => {
  const tempPaths: string[] = []

  afterEach(() => {
    for (const path of tempPaths.splice(0)) {
      rmSync(path, { recursive: true, force: true })
    }
  })

  it('inspects and continues while MERGE_HEAD is also present', async () => {
    const { repoPath, git, write } = createRebaseMergesRepo(tempPaths)
    expect(() => git('rebase', '--rebase-merges', 'main')).toThrow()
    // The replayed merge leaves MERGE_HEAD, so the status reads it as a merge.
    await expect(detectConflictOperation(repoPath)).resolves.toBe('merge')
    write('file.txt', 'merged\n')
    git('add', 'file.txt')

    const inspected = await continueRebase(repoPath, 'inspect')
    expect(inspected).toMatchObject({ outcome: 'inspected', branch: 'topic' })
    await expect(
      continueRebase(repoPath, 'continue', { expected: inspected.stop })
    ).resolves.toMatchObject({ outcome: 'completed', branch: 'topic' })

    await expect(detectConflictOperation(repoPath)).resolves.toBe('unknown')
    expect(git('branch', '--show-current').trim()).toBe('topic')
    expect(git('log', '-1', '--format=%s').trim()).toBe('merge side')
    expect(git('log', '-1', '--format=%P').trim().split(' ')).toHaveLength(2)
    expect(git('show', 'HEAD:file.txt')).toBe('merged\n')
    expect(git('show', 'HEAD:other.txt')).toBe('main\n')
  })

  it('reports conflicted when continuing a pick stops on the replayed merge', async () => {
    const { repoPath, git, write } = createRebaseMergesRepo(tempPaths, { conflictingPick: true })
    expect(() => git('rebase', '--rebase-merges', 'main')).toThrow()
    await expect(detectConflictOperation(repoPath)).resolves.toBe('rebase')
    write('pick.txt', 'resolved\n')
    git('add', 'pick.txt')

    const inspected = await continueRebase(repoPath, 'inspect')
    expect(inspected).toMatchObject({ outcome: 'inspected', branch: 'topic' })
    // The merge replayed after the pick conflicts again and leaves MERGE_HEAD beside the rebase.
    await expect(
      continueRebase(repoPath, 'continue', { expected: inspected.stop })
    ).resolves.toMatchObject({ outcome: 'conflicted', branch: 'topic' })
    await expect(detectConflictOperation(repoPath)).resolves.toBe('merge')
    expect(git('diff', '--name-only', '--diff-filter=U').trim()).toBe('file.txt')
  })
})
