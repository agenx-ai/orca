import { execFile } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

function objectOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Expected an object result')
  }
  return Object.fromEntries(Object.entries(value))
}

function stringOf(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('Expected a string value')
  }
  return value
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

let sandbox: string
let repoPath: string
let selector: string
let otherSelector: string
let helperPidFile: string
let dispatcher: RpcDispatcher
let savedPath: string | undefined
let savedGlobalConfig: string | undefined

async function pairedCall(method: string, params: RpcRequest['params']): Promise<unknown> {
  const response: RpcResponse = await dispatcher.dispatch(
    { id: 'paired-submodule', authToken: 'test', method, params },
    { callerScope: { kind: 'runtime-paired', grants: [] } }
  )
  if (!response.ok) {
    throw new Error(`${method} failed: ${response.error.code} ${response.error.message}`)
  }
  return response.result
}

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-paired-submodule-')))
  repoPath = join(sandbox, 'repo')
  await mkdir(repoPath, { recursive: true })
  await git(repoPath, 'init', '-q', '-b', 'main')
  await git(repoPath, 'config', 'user.name', 'Test')
  await git(repoPath, 'config', 'user.email', 'test@example.test')
  await git(repoPath, 'config', 'commit.gpgsign', 'false')
  await git(repoPath, 'config', 'core.hooksPath', '')
  await writeFile(join(repoPath, 'base.txt'), 'base\n')
  await git(repoPath, 'add', 'base.txt')
  await git(repoPath, 'commit', '-qm', 'base')

  const store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  const runtime = new OrcaRuntimeService(store)
  const added = await addLocalRepoFromPath(store, repoPath, 'git')
  if ('error' in added) {
    throw new Error(added.error)
  }
  selector = `id:${added.repo.id}::${repoPath}`
  otherSelector = `id:${added.repo.id}::${join(sandbox, 'other-repo')}`
  dispatcher = new RpcDispatcher({ runtime, methods: GIT_METHODS })

  const helperDir = join(sandbox, 'bin')
  await mkdir(helperDir)
  helperPidFile = join(sandbox, 'helper.pid')
  const helperSource = [
    "const { writeFileSync } = require('node:fs')",
    `writeFileSync(${JSON.stringify(helperPidFile)}, String(process.pid))`,
    'setInterval(() => {}, 60_000)',
    ''
  ].join('\n')
  if (process.platform === 'win32') {
    const helperScript = join(helperDir, 'git-remote-slow.js')
    const helper = join(helperDir, 'git-remote-slow.cmd')
    await writeFile(helperScript, helperSource)
    await writeFile(helper, `@echo off\r\n"${process.execPath}" "${helperScript}" %*\r\n`)
  } else {
    const helper = join(helperDir, 'git-remote-slow')
    await writeFile(helper, `#!/usr/bin/env node\n${helperSource}`, { mode: 0o755 })
    await chmod(helper, 0o755)
  }
  const globalConfig = join(sandbox, 'gitconfig')
  await writeFile(globalConfig, '[protocol "slow"]\n\tallow = always\n')
  savedPath = process.env.PATH
  savedGlobalConfig = process.env.GIT_CONFIG_GLOBAL
  process.env.PATH = [helperDir, savedPath ?? ''].join(delimiter)
  process.env.GIT_CONFIG_GLOBAL = globalConfig

  const head = await git(repoPath, 'rev-parse', 'HEAD')
  await writeFile(
    join(repoPath, '.gitmodules'),
    '[submodule "sub"]\n\tpath = sub\n\turl = slow::foo\n'
  )
  await git(repoPath, 'update-index', '--add', '--cacheinfo', `160000,${head},sub`)
  await git(repoPath, 'add', '.gitmodules')
  await git(repoPath, 'commit', '-qm', 'add slow submodule')
})

afterEach(async () => {
  if (savedPath === undefined) {
    delete process.env.PATH
  } else {
    process.env.PATH = savedPath
  }
  if (savedGlobalConfig === undefined) {
    delete process.env.GIT_CONFIG_GLOBAL
  } else {
    process.env.GIT_CONFIG_GLOBAL = savedGlobalConfig
  }
  const helperPid = Number((await readFile(helperPidFile, 'utf8').catch(() => '')).trim())
  if (helperPid > 0 && isProcessAlive(helperPid)) {
    try {
      process.kill(helperPid, 'SIGKILL')
    } catch {
      // The helper already exited.
    }
  }
  await closeTestStores()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

describe('paired host submodule action task RPCs', () => {
  it('round-trips start, progress and cancel, isolates taskId and selector, and stops the Git child', async () => {
    const started = objectOf(
      await pairedCall('git.submoduleActionStart', { worktree: selector, action: 'init' })
    )
    const taskId = stringOf(started.taskId)
    expect(taskId.length).toBeGreaterThan(0)

    let helperPid = 0
    try {
      await vi.waitFor(
        async () => {
          const pidText = (await readFile(helperPidFile, 'utf8').catch(() => '')).trim()
          expect(pidText).not.toBe('')
          helperPid = Number(pidText)
          expect(helperPid).toBeGreaterThan(0)
          expect(isProcessAlive(helperPid)).toBe(true)
        },
        { timeout: 5000 }
      )

      await expect(
        pairedCall('git.submoduleActionProgress', { worktree: selector, taskId })
      ).resolves.toMatchObject({
        active: true,
        cancelled: false,
        error: null,
        lastLine: expect.any(String)
      })

      await expect(
        pairedCall('git.submoduleActionProgress', { worktree: selector, taskId: `${taskId}-other` })
      ).resolves.toBeNull()
      await expect(
        pairedCall('git.submoduleActionCancel', { worktree: selector, taskId: `${taskId}-other` })
      ).resolves.toEqual({ cancelled: false })
      await expect(
        pairedCall('git.submoduleActionProgress', { worktree: otherSelector, taskId })
      ).resolves.toBeNull()
      await expect(
        pairedCall('git.submoduleActionCancel', { worktree: otherSelector, taskId })
      ).resolves.toEqual({ cancelled: false })
      await expect(
        pairedCall('git.submoduleActionProgress', { worktree: selector, taskId })
      ).resolves.toMatchObject({ active: true, cancelled: false })
      expect(isProcessAlive(helperPid)).toBe(true)

      await expect(
        pairedCall('git.submoduleActionCancel', { worktree: selector, taskId })
      ).resolves.toEqual({ cancelled: true })
      await expect(
        pairedCall('git.submoduleActionCancel', { worktree: selector, taskId })
      ).resolves.toEqual({ cancelled: false })
      await vi.waitFor(
        async () => {
          await expect(
            pairedCall('git.submoduleActionProgress', { worktree: selector, taskId })
          ).resolves.toMatchObject({ active: false, cancelled: true, error: null })
          expect(isProcessAlive(helperPid)).toBe(false)
        },
        { timeout: 5000 }
      )
    } finally {
      await pairedCall('git.submoduleActionCancel', { worktree: selector, taskId }).catch(
        () => undefined
      )
      await vi
        .waitFor(
          async () => {
            await expect(
              pairedCall('git.submoduleActionProgress', { worktree: selector, taskId })
            ).resolves.toMatchObject({ active: false })
          },
          { timeout: 5000 }
        )
        .catch(() => undefined)
      const recordedPid = Number((await readFile(helperPidFile, 'utf8').catch(() => '')).trim())
      for (const pid of [helperPid, recordedPid]) {
        if (pid > 0 && isProcessAlive(pid)) {
          try {
            process.kill(pid, 'SIGKILL')
          } catch {
            // The helper already exited.
          }
        }
      }
    }
  })
})
