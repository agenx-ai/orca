import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { getHistory } from '../history'
import { getBlame } from './git-blame-read'
import { getCommitLineDiff } from './git-commit-line-diff'

const OLD_PATH = 'old name.txt'
const NEW_PATH = '新 name.txt'
let repo: string
let root: string

async function git(...args: string[]): Promise<string> {
  return (await gitExecFileAsync(['-C', repo, ...args], { cwd: repo })).stdout.trim()
}

async function commit(subject: string): Promise<string> {
  await git('add', '--all')
  await git('commit', '-qm', subject)
  return git('rev-parse', 'HEAD')
}

beforeEach(async () => {
  vi.stubEnv('GIT_CEILING_DIRECTORIES', tmpdir())
  repo = await mkdtemp(join(tmpdir(), 'orca-blame-'))
  await git('init', '-qb', 'main')
  await git('config', 'user.name', 'Orca Test')
  await git('config', 'user.email', 'orca@example.test')
  await writeFile(join(repo, OLD_PATH), 'alpha\nbeta\ncharlie\ndelta\necho\nfoxtrot\n')
  root = await commit('Initial content')
})

afterEach(async () => {
  await rm(repo, { recursive: true, force: true })
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function renameAndEdit(): Promise<string> {
  await git('mv', '--', OLD_PATH, NEW_PATH)
  await writeFile(join(repo, NEW_PATH), 'alpha\nBETA\ncharlie\ninserted\ndelta\necho\nFOXTROT\n')
  return commit('Rename and edit')
}

describe('blame and single-line changes in a real Git repo', () => {
  it('returns the configured user in history and blame, with aligned origins across a rename', async () => {
    const renamed = await renameAndEdit()
    const currentUser = { name: 'Orca Test', email: 'orca@example.test' }
    expect((await getHistory(repo)).currentUser).toEqual(currentUser)
    const result = await getBlame(repo, NEW_PATH)
    expect(result).toMatchObject({ kind: 'ready', currentUser })
    if (result.kind !== 'ready') {
      throw new Error(`Expected blame, got ${result.kind}`)
    }
    const previous = { oid: root, path: OLD_PATH }
    expect(result.commits.map(({ oid }) => oid)).toEqual([renamed, root])
    expect(result.ranges).toEqual([1, 1, 1, 2, 1, 0, 3, 1, 1, 4, 1, 0, 5, 2, 1, 7, 1, 0])
    expect(result.origins).toEqual([
      { originalStartLine: 1, originalPath: OLD_PATH },
      { originalStartLine: 2, originalPath: NEW_PATH, previous },
      { originalStartLine: 3, originalPath: OLD_PATH },
      { originalStartLine: 4, originalPath: NEW_PATH, previous },
      { originalStartLine: 4, originalPath: OLD_PATH },
      { originalStartLine: 7, originalPath: NEW_PATH, previous }
    ])
  })

  it('returns the old and new contents for a modification across a rename and only new text for an addition', async () => {
    const oid = await renameAndEdit()
    await expect(
      getCommitLineDiff(repo, { oid, path: NEW_PATH, originalLine: 2 })
    ).resolves.toEqual({
      previousOid: root,
      oldLine: 'beta',
      newLine: 'BETA'
    })
    await expect(
      getCommitLineDiff(repo, { oid, path: NEW_PATH, originalLine: 4 })
    ).resolves.toEqual({
      previousOid: root,
      oldLine: null,
      newLine: 'inserted'
    })
    await expect(
      getCommitLineDiff(repo, { oid, path: NEW_PATH, originalLine: 3 })
    ).resolves.toBeNull()
  })

  it('compares the first commit to the empty tree with no previous revision', async () => {
    await expect(
      getCommitLineDiff(repo, { oid: root, path: OLD_PATH, originalLine: 3 })
    ).resolves.toEqual({
      previousOid: null,
      oldLine: null,
      newLine: 'charlie'
    })
  })

  it('blames a file at an earlier revision by its path there, after its directory is gone', async () => {
    await mkdir(join(repo, 'gone'))
    await writeFile(join(repo, 'gone', 'moved.txt'), 'one\ntwo\n')
    const before = await commit('Add moved')
    await git('mv', '--', 'gone/moved.txt', 'moved.txt')
    await writeFile(join(repo, 'moved.txt'), 'one\nTWO\n')
    await commit('Move and edit')
    const currentUser = { name: 'Orca Test', email: 'orca@example.test' }
    const result = await getBlame(repo, 'gone/moved.txt', {}, undefined, true, before)
    expect(result).toMatchObject({
      kind: 'ready',
      headOid: before,
      headText: 'one\ntwo\n',
      commits: [{ oid: before, summary: 'Add moved' }],
      ranges: [1, 2, 0],
      origins: [{ originalStartLine: 1, originalPath: 'gone/moved.txt' }],
      currentUser
    })
    expect(result).not.toHaveProperty('workingTreeState')
    await expect(getBlame(repo, 'gone/moved.txt', {}, before, true, before)).resolves.toEqual({
      kind: 'unchanged',
      currentUser
    })
    await expect(getBlame(repo, 'moved.txt', {}, undefined, false, before)).resolves.toMatchObject({
      kind: 'untracked'
    })
  })

  it('refreshes the staged baseline without recomputing committed attribution', async () => {
    await writeFile(join(repo, OLD_PATH), 'staged\nbeta\n')
    await git('add', '--', OLD_PATH)
    await writeFile(join(repo, OLD_PATH), 'staged\nunstaged\n')
    const modified = new Date('2025-01-01T00:00:00Z')
    await utimes(join(repo, OLD_PATH), modified, modified)
    await expect(getBlame(repo, OLD_PATH, {}, root, true)).resolves.toMatchObject({
      worktreeMtime: 1_735_689_600_000,
      kind: 'unchanged',
      workingTreeState: 'working',
      indexText: 'staged\nbeta\n'
    })
    await git('reset', '-q', 'HEAD', '--', OLD_PATH)
    const reset = await getBlame(repo, OLD_PATH, {}, root, true)
    expect(reset).toMatchObject({ kind: 'unchanged', workingTreeState: 'working' })
    expect(reset).not.toHaveProperty('indexText')
  })

  it('distinguishes staged additions from untracked and ignored files', async () => {
    await writeFile(join(repo, '.gitignore'), 'ignored.txt\n')
    for (const path of ['new.txt', 'ignored.txt']) {
      await writeFile(join(repo, path), 'new line\n')
      const result = await getBlame(repo, path, {}, undefined, true)
      expect(result.kind).toBe('untracked')
      expect(result).not.toHaveProperty('indexText')
    }
    await git('add', '--', 'new.txt')
    await expect(getBlame(repo, 'new.txt', {}, undefined, true)).resolves.toMatchObject({
      kind: 'untracked',
      indexText: 'new line\n'
    })
  })

  it('refreshes and clears the configured user while HEAD stays the same', async () => {
    await expect(getBlame(repo, OLD_PATH, {}, root)).resolves.toMatchObject({
      kind: 'unchanged',
      currentUser: { name: 'Orca Test', email: 'orca@example.test' }
    })
    await git('config', 'user.name', '')
    await git('config', 'user.email', '')
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000)
    await expect(getBlame(repo, OLD_PATH, {}, root)).resolves.toEqual({
      kind: 'unchanged',
      currentUser: null
    })
  })

  it('does not treat a shallow boundary as a root commit', async () => {
    await writeFile(join(repo, OLD_PATH), 'edited\n')
    const oid = await commit('Edit line')
    const shallow = join(repo, 'shallow')
    await git('clone', '-q', '--depth', '1', pathToFileURL(repo).href, shallow)
    await expect(
      getCommitLineDiff(shallow, { oid, path: OLD_PATH, originalLine: 1 })
    ).resolves.toBeNull()
  })

  it('returns CRLF file contents without line terminators', async () => {
    await git('config', 'core.autocrlf', 'false')
    await writeFile(join(repo, 'crlf.txt'), 'one\r\n')
    const previousOid = await commit('CRLF file')
    await writeFile(join(repo, 'crlf.txt'), 'two\r\n')
    const oid = await commit('Edit CRLF file')
    await expect(
      getCommitLineDiff(repo, { oid, path: 'crlf.txt', originalLine: 1 })
    ).resolves.toEqual({
      previousOid,
      oldLine: 'one',
      newLine: 'two'
    })
  })

  it('reports an unresolved index conflict instead of a staged baseline', async () => {
    await git('switch', '-qc', 'incoming')
    await writeFile(join(repo, OLD_PATH), 'incoming\n')
    await commit('Incoming')
    await git('switch', '-q', 'main')
    await writeFile(join(repo, OLD_PATH), 'local\n')
    const local = await commit('Local')
    await expect(git('merge', '--no-edit', 'incoming')).rejects.toThrow()
    await expect(getBlame(repo, OLD_PATH, {}, local, true)).resolves.toMatchObject({
      kind: 'unchanged',
      workingTreeState: 'conflict'
    })
  })
})
