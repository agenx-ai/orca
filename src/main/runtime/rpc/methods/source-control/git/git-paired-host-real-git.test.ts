import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addLocalRepoFromPath } from '../../../../../ipc/repos/local-repo-registration'
import { Store } from '../../../../../persistence/loading-store/store'
import {
  closeTestStores,
  createSqliteTestStore
} from '../../../../../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../../../../orca-runtime'
import type { RpcRequest, RpcResponse } from '../../../core'
import { RpcDispatcher } from '../../../dispatcher'
import { GIT_METHODS } from './git'

const execFileAsync = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd })
  return stdout.trim()
}

// Git prints forward slashes on Windows, where path.join uses backslashes.
const slash = (value: string) => value.replace(/\\/g, '/')

async function commitAs(cwd: string, name: string, subject: string): Promise<void> {
  await git(
    cwd,
    '-c',
    `user.name=${name}`,
    '-c',
    `user.email=${name.toLowerCase()}@example.test`,
    'commit',
    '-qm',
    subject
  )
}

function objectOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Expected an object result')
  }
  return Object.fromEntries(Object.entries(value))
}

function arrayOf(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error('Expected an array result')
  }
  return value
}

function stringOf(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('Expected a string value')
  }
  return value
}

let sandbox: string
let repoPath: string
let selector: string
let dispatcher: RpcDispatcher

async function pairedCall(method: string, params: RpcRequest['params']): Promise<unknown> {
  const response: RpcResponse = await dispatcher.dispatch(
    { id: 'paired-request', authToken: 'test', method, params },
    { callerScope: { kind: 'runtime-paired', grants: [] } }
  )
  if (!response.ok) {
    throw new Error(`${method} failed: ${response.error.code} ${response.error.message}`)
  }
  return response.result
}

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-paired-git-rpc-')))
  repoPath = join(sandbox, 'repo')
  await mkdir(repoPath, { recursive: true })
  await git(repoPath, 'init', '-q', '-b', 'main')
  await git(repoPath, 'config', 'user.name', 'Bob')
  await git(repoPath, 'config', 'user.email', 'bob@example.test')
  await git(repoPath, 'config', 'commit.gpgsign', 'false')
  await git(repoPath, 'config', 'core.hooksPath', '')
  await git(repoPath, 'config', 'core.autocrlf', 'false')
  await writeFile(join(repoPath, 'base.txt'), 'base\n')
  await git(repoPath, 'add', 'base.txt')
  await commitAs(repoPath, 'Bob', 'base')

  const store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  const runtime = new OrcaRuntimeService(store)
  const added = await addLocalRepoFromPath(store, repoPath, 'git')
  if ('error' in added) {
    throw new Error(added.error)
  }
  selector = `id:${added.repo.id}::${repoPath}`
  dispatcher = new RpcDispatcher({ runtime, methods: GIT_METHODS })
})

afterEach(async () => {
  await closeTestStores()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

describe('paired host Git read RPCs', () => {
  it('round-trips history path, follow, author and paging filters through paired dispatch', async () => {
    await writeFile(join(repoPath, 'old.txt'), 'one\ntwo\nthree\nfour\n')
    await git(repoPath, 'add', 'old.txt')
    await commitAs(repoPath, 'Bob', 'add old')
    await writeFile(join(repoPath, 'other.txt'), 'other\n')
    await git(repoPath, 'add', 'other.txt')
    await commitAs(repoPath, 'Bob', 'add other')
    await git(repoPath, 'mv', 'old.txt', 'new.txt')
    await commitAs(repoPath, 'Alice', 'rename old to new')
    await writeFile(join(repoPath, 'new.txt'), 'one\ntwo\nthree\nfour\nfive\n')
    await git(repoPath, 'add', 'new.txt')
    await commitAs(repoPath, 'Bob', 'edit new')

    const followed = await pairedCall('git.history', {
      worktree: selector,
      path: 'new.txt',
      follow: true
    })
    expect(followed).toMatchObject({
      items: [
        { subject: 'edit new', author: 'Bob' },
        { subject: 'rename old to new', author: 'Alice' },
        { subject: 'add old', author: 'Bob' }
      ],
      hasMore: false
    })

    const byAuthor = await pairedCall('git.history', {
      worktree: selector,
      author: 'Alice <alice@example.test>',
      authorExact: true
    })
    expect(byAuthor).toMatchObject({
      items: [{ subject: 'rename old to new', author: 'Alice' }],
      hasMore: false
    })

    const page = await pairedCall('git.history', {
      worktree: selector,
      limit: 2,
      skip: 1
    })
    expect(page).toMatchObject({
      items: [{ subject: 'rename old to new' }, { subject: 'add other' }],
      hasMore: true
    })
  })

  it('returns the staged indexOid for a paired status call', async () => {
    await writeFile(join(repoPath, 'base.txt'), 'staged\n')
    await git(repoPath, 'add', 'base.txt')
    const indexOid = await git(repoPath, 'rev-parse', ':base.txt')

    const status = await pairedCall('git.status', { worktree: selector })

    expect(status).toMatchObject({
      entries: [
        expect.objectContaining({
          path: 'base.txt',
          status: 'modified',
          area: 'staged',
          indexOid
        })
      ]
    })
  })

  it('selects the staged or unstaged side of git.diff through paired dispatch', async () => {
    await writeFile(join(repoPath, 'side.txt'), 'base\n')
    await git(repoPath, 'add', 'side.txt')
    await commitAs(repoPath, 'Bob', 'add side')
    await writeFile(join(repoPath, 'side.txt'), 'index\n')
    await git(repoPath, 'add', 'side.txt')
    await writeFile(join(repoPath, 'side.txt'), 'worktree\n')

    const staged = await pairedCall('git.diff', {
      worktree: selector,
      filePath: 'side.txt',
      staged: true
    })
    expect(staged).toMatchObject({
      kind: 'text',
      originalContent: 'base\n',
      modifiedContent: 'index\n'
    })

    const unstaged = await pairedCall('git.diff', {
      worktree: selector,
      filePath: 'side.txt',
      staged: false
    })
    expect(unstaged).toMatchObject({
      kind: 'text',
      originalContent: 'index\n',
      modifiedContent: 'worktree\n'
    })
  })
})

describe('paired host Git action groups', () => {
  it('round-trips stash, tag, remote, ref actions, worktreeList and contributors with one selector', async () => {
    const headOid = await git(repoPath, 'rev-parse', 'HEAD')
    await git(repoPath, 'branch', 'feature')
    await writeFile(join(repoPath, 'base.txt'), 'stashed\n')

    expect(
      await pairedCall('git.stashCreate', { worktree: selector, message: 'paired stash' })
    ).toEqual({ ok: true })
    const stashList = arrayOf(await pairedCall('git.stashList', { worktree: selector }))
    expect(stashList).toEqual([
      expect.objectContaining({
        selector: 'stash@{0}',
        message: expect.stringContaining('paired stash')
      })
    ])
    const stashCommit = stringOf(objectOf(stashList[0]).commit)
    expect(await git(repoPath, 'status', '--porcelain')).toBe('')
    expect(
      await pairedCall('git.stashApply', { worktree: selector, index: 0, commit: stashCommit })
    ).toMatchObject({ ok: true })
    await expect(readFile(join(repoPath, 'base.txt'), 'utf8')).resolves.toBe('stashed\n')
    expect(
      await pairedCall('git.stashDrop', { worktree: selector, index: 0, commit: stashCommit })
    ).toEqual({ ok: true })
    expect(await pairedCall('git.stashList', { worktree: selector })).toEqual([])

    expect(
      await pairedCall('git.tagCreate', {
        worktree: selector,
        name: 'v1',
        message: 'paired release',
        target: headOid
      })
    ).toEqual({ ok: true })
    expect(await pairedCall('git.tagList', { worktree: selector })).toEqual([
      expect.objectContaining({ name: 'v1', message: 'paired release', target: headOid })
    ])
    expect(await pairedCall('git.tagDelete', { worktree: selector, name: 'v1' })).toEqual({
      ok: true
    })
    expect(await pairedCall('git.tagList', { worktree: selector })).toEqual([])

    const originPath = join(sandbox, 'origin.git')
    await git(sandbox, 'init', '-q', '--bare', originPath)
    expect(
      await pairedCall('git.remoteAdd', { worktree: selector, name: 'origin', url: originPath })
    ).toEqual({ ok: true })
    expect(await pairedCall('git.remoteList', { worktree: selector })).toEqual([
      expect.objectContaining({ name: 'origin', fetchUrl: originPath })
    ])
    expect(
      await pairedCall('git.pushRef', {
        worktree: selector,
        remote: 'origin',
        ref: { kind: 'branch', name: 'main' }
      })
    ).toEqual({ ok: true })
    expect(await git(originPath, 'rev-parse', 'refs/heads/main')).toBe(headOid)
    expect(await pairedCall('git.remoteRemove', { worktree: selector, name: 'origin' })).toEqual({
      ok: true
    })
    expect(await pairedCall('git.remoteList', { worktree: selector })).toEqual([])

    expect(
      await pairedCall('git.branchRename', {
        worktree: selector,
        name: 'feature',
        newName: 'feature-renamed'
      })
    ).toEqual({ ok: true })
    expect(await git(repoPath, 'rev-parse', '--verify', 'refs/heads/feature-renamed')).toBe(headOid)
    expect(
      await pairedCall('git.branchDelete', { worktree: selector, name: 'feature-renamed' })
    ).toEqual({ ok: true })
    await expect(
      git(repoPath, 'rev-parse', '--verify', 'refs/heads/feature-renamed')
    ).rejects.toThrow()

    const worktrees = arrayOf(await pairedCall('git.worktreeList', { worktree: selector }))
    expect(
      worktrees.map((entry) => {
        const record = objectOf(entry)
        return { ...record, path: slash(stringOf(record.path)) }
      })
    ).toEqual([
      expect.objectContaining({
        path: slash(repoPath),
        head: headOid,
        branch: 'refs/heads/main',
        isCurrent: true
      })
    ])

    const contributors = arrayOf(
      await pairedCall('git.contributors', { worktree: selector, scope: 'head' })
    )
    expect(contributors).toEqual([
      expect.objectContaining({ email: 'bob@example.test', commitCount: expect.any(Number) })
    ])
  })
})
