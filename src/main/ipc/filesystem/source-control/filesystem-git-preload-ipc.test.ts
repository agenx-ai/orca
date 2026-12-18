import { execFile } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GIT_STAGE_CONTENT_FILTERED_MESSAGE } from '../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { addLocalRepoFromPath } from '../../../ipc/repos/local-repo-registration'
import { Store } from '../../../persistence/loading-store/store'
import {
  closeTestStores,
  createSqliteTestStore
} from '../../../persistence/persistence-test-harness'
import { gitApi } from '../../../../preload/api/source-control/git-bridge'
import { createFilesystemHandlerContext } from '../filesystem-handler-context'
import { createSenderScopedRequestCancellations } from '../../renderer-requests/sender-scoped-request-cancellation'
import { registerFilesystemGitCommitHandlers } from './filesystem-git-commit-handlers'
import { registerFilesystemGitIndexHandlers } from './filesystem-git-index-handlers'

const execFileAsync = promisify(execFile)

const ipcHandlers = vi.hoisted(
  () => new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
)

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, listener)
    },
    removeHandler: (channel: string) => {
      ipcHandlers.delete(channel)
    }
  },
  ipcRenderer: {
    invoke: async (channel: string, ...args: unknown[]) => {
      const listener = ipcHandlers.get(channel)
      if (!listener) {
        throw new Error(`No IPC handler registered for ${channel}`)
      }
      return await listener({}, ...args)
    }
  }
}))

async function gitRaw(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd })
  return stdout
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await gitRaw(cwd, ...args)).trim()
}

let sandbox: string
let repoPath: string

beforeEach(async () => {
  ipcHandlers.clear()
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-git-preload-ipc-')))
  const globalConfig = join(sandbox, 'gitconfig')
  await writeFile(globalConfig, '')
  vi.stubEnv('GIT_CONFIG_GLOBAL', globalConfig)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  repoPath = join(sandbox, 'repo')
  await mkdir(repoPath, { recursive: true })
  await git(repoPath, 'init', '-q', '-b', 'main')
  await git(repoPath, 'config', 'user.name', 'Test')
  await git(repoPath, 'config', 'user.email', 'test@example.test')
  await git(repoPath, 'config', 'commit.gpgsign', 'false')
  await git(repoPath, 'config', 'core.autocrlf', 'false')
  await git(repoPath, 'config', 'core.hooksPath', '.git/hooks')
  await writeFile(join(repoPath, 'file.txt'), 'one\ntwo\nthree\n')
  await git(repoPath, 'add', 'file.txt')
  await git(repoPath, 'commit', '-qm', 'base')

  const store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  const added = await addLocalRepoFromPath(store, repoPath, 'git')
  if ('error' in added) {
    throw new Error(added.error)
  }
  const context = createFilesystemHandlerContext(
    store,
    undefined,
    createSenderScopedRequestCancellations(),
    createSenderScopedRequestCancellations()
  )
  registerFilesystemGitCommitHandlers(context)
  registerFilesystemGitIndexHandlers(context)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await closeTestStores()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

describe('preload Git IPC parameters and failure diagnostics', () => {
  it('sends amend and stageContent arguments through preload IPC to real Git', async () => {
    await writeFile(join(repoPath, 'second.txt'), 'second\n')
    await git(repoPath, 'add', 'second.txt')
    await git(repoPath, 'commit', '-qm', 'second draft')
    await writeFile(join(repoPath, 'extra.txt'), 'extra\n')
    await git(repoPath, 'add', 'extra.txt')

    await expect(
      gitApi.commit({ worktreePath: repoPath, message: 'second final', amend: true })
    ).resolves.toEqual({ success: true })
    expect(await git(repoPath, 'rev-list', '--count', 'HEAD')).toBe('2')
    expect(await git(repoPath, 'log', '--format=%s')).toBe('second final\nbase')
    expect(await git(repoPath, 'ls-tree', '--name-only', 'HEAD')).toBe(
      'extra.txt\nfile.txt\nsecond.txt'
    )
    expect(await git(repoPath, 'status', '--porcelain')).toBe('')

    await gitApi.stageContent({
      worktreePath: repoPath,
      filePath: 'file.txt',
      content: 'one\nthree\n'
    })
    expect(await gitRaw(repoPath, 'show', ':file.txt')).toBe('one\nthree\n')
    expect(await readFile(join(repoPath, 'file.txt'), 'utf8')).toBe('one\ntwo\nthree\n')
  })

  it('returns sanitized single-line failure diagnostics through preload IPC', async () => {
    const hook = join(repoPath, '.git', 'hooks', 'pre-commit')
    // Git for Windows runs shell hooks through its bundled sh, so this hook is cross-platform.
    await writeFile(
      hook,
      [
        '#!/bin/sh',
        "echo 'hint: pre-commit hook output'",
        'echo "fatal: unable to access \'https://user:s3cr3t@git.example.test/team/repo.git/\': Could not resolve host: git.example.test" >&2',
        'exit 1',
        ''
      ].join('\n')
    )
    await chmod(hook, 0o755)
    await writeFile(join(repoPath, 'file.txt'), 'changed\n')
    await git(repoPath, 'add', 'file.txt')

    const failure = await gitApi.commit({ worktreePath: repoPath, message: 'blocked' })

    expect(failure).toEqual({
      success: false,
      error:
        "fatal: unable to access 'https://git.example.test/team/repo.git/': Could not resolve host: git.example.test"
    })
    const message = typeof failure.error === 'string' ? failure.error : ''
    expect(message).not.toContain('\n')
    expect(message).not.toContain('s3cr3t')
    expect(message).not.toContain('user:')

    await writeFile(join(repoPath, '.gitattributes'), 'secret.txt filter=crypt\n')
    await writeFile(join(repoPath, 'secret.txt'), 'TOP SECRET\n')
    await git(repoPath, 'add', '.gitattributes', 'secret.txt')
    await rm(hook, { force: true })
    await git(
      repoPath,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.test',
      'commit',
      '-qm',
      'secret'
    )

    let stageError: unknown
    try {
      await gitApi.stageContent({
        worktreePath: repoPath,
        filePath: 'secret.txt',
        content: 'partial secret\n'
      })
    } catch (error) {
      stageError = error
    }
    expect(stageError).toBeInstanceOf(Error)
    const stageMessage = stageError instanceof Error ? stageError.message : ''
    expect(stageMessage).toBe(GIT_STAGE_CONTENT_FILTERED_MESSAGE)
    expect(stageMessage).not.toContain('\n')
    expect(stageMessage).not.toContain('TOP SECRET')
    expect(stageMessage).not.toContain('partial secret')
    expect(stageMessage).not.toContain(repoPath)
    expect(await gitRaw(repoPath, 'show', ':secret.txt')).toBe('TOP SECRET\n')
  })
})
