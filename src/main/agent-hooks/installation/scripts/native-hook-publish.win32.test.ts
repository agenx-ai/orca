import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../../shared/file-write/windows-transient-lock-removal'
import { getLockedExecutableAsidePath } from './locked-executable-rename'
import {
  installBundledNativeHookExecutable,
  publishBundledNativeHookExecutable
} from './native-hook-publish'

describe.runIf(process.platform === 'win32')('publishing over a running hook executable', () => {
  let dir: string
  let destination: string
  let stopRunning: () => Promise<void>
  let isRunning: () => boolean

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'orca-hook-publish-'))
    destination = join(dir, 'agent-hooks', 'orca-agent-hook.exe')
    mkdirSync(dirname(destination))
    // Any executable holds its image lock while it runs; Node is the one always here.
    copyFileSync(process.execPath, destination)
    const running = spawnProcess({
      program: destination,
      args: ['-e', "process.stdout.write('ready'); process.stdin.resume()"],
      stdio: ['pipe', 'pipe', 'ignore']
    })
    const closed = new Promise<void>((resolve) => running.once('close', () => resolve()))
    isRunning = () => running.exitCode === null
    stopRunning = async () => {
      running.stdin?.end()
      await closed
    }
    await new Promise<void>((resolve, reject) => {
      running.stdout?.once('data', () => resolve())
      running.once('error', reject)
    })
    const source = join(dir, 'bundled.exe')
    writeFileSync(source, 'new build')
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await stopRunning()
    removeTreeSync(dir)
  })

  it.each([
    [
      'refresh',
      () => publishBundledNativeHookExecutable(destination, { createMissing: false }),
      () => true
    ],
    [
      'startup install',
      () => publishBundledNativeHookExecutable(destination, { createMissing: true }),
      () => true
    ],
    ['install', () => installBundledNativeHookExecutable(destination), () => destination]
  ])('%s moves the running copy aside and places the new build', async (_name, publish, usable) => {
    expect(await publish()).toBe(usable())
    expect(readFileSync(destination, 'utf8')).toBe('new build')
    expect(existsSync(getLockedExecutableAsidePath(destination))).toBe(true)
    expect(isRunning()).toBe(true)
  })
})
