import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type * as Os from 'node:os'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const home = vi.hoisted(() => ({ dir: '' }))
vi.mock('node:os', async (original) => {
  const os = await original<typeof Os>()
  return { ...os, homedir: () => home.dir }
})

import { getInstalledNativeHookExecutablePath } from '../../../agent-hooks/installation/commands/native-hook-executable'
import { getManagedScriptPath } from '../definitions/codex-hook-definition'
import { readCodexLaunchPreparationInputs } from './codex-launch-preparation-inputs'

const runtimeHome = (): string => join(home.dir, 'runtime-home')
const readDigest = async (): Promise<string | undefined> =>
  (await readCodexLaunchPreparationInputs(runtimeHome()))?.digest

function writeExecutable(path: string, content: string, mode = 0o755): void {
  writeFileSync(path, content)
  chmodSync(path, mode)
}

beforeEach(() => {
  home.dir = mkdtempSync(join(tmpdir(), 'orca-codex-prep-inputs-'))
  for (const dir of [runtimeHome(), join(home.dir, '.codex')]) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'config.toml'), '')
    writeFileSync(join(dir, 'hooks.json'), '{}')
  }
  mkdirSync(join(home.dir, '.orca', 'agent-hooks'), { recursive: true })
})

afterEach(() => rmSync(home.dir, { recursive: true, force: true }))

describe('readCodexLaunchPreparationInputs hook file', () => {
  it.each([
    ['native executable', getInstalledNativeHookExecutablePath],
    ['legacy script', getManagedScriptPath]
  ])('is reusable with only the %s and changes with its bytes', async (_name, hookPath) => {
    writeExecutable(hookPath(), 'first')
    const first = await readDigest()

    expect(first).toEqual(expect.any(String))
    expect(await readDigest()).toBe(first)
    writeExecutable(hookPath(), 'second')
    expect(await readDigest()).not.toBe(first)
  })

  it('declines reuse while no hook file is installed', async () => {
    expect(await readDigest()).toBeUndefined()
  })

  it.skipIf(process.platform === 'win32')(
    'declines reuse while the native executable still needs a mode repair',
    async () => {
      writeExecutable(getManagedScriptPath(), 'script')
      writeExecutable(getInstalledNativeHookExecutablePath(), 'binary', 0o644)

      expect(await readDigest()).toBeUndefined()
    }
  )
})
