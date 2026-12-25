import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import type * as NodeOs from 'node:os'
import { tmpdir } from 'node:os'
import type * as NativeHookExecutable from '../agent-hooks/installation/commands/native-hook-executable'
import { dirname, join } from 'node:path'
import { getAgentHookConfigPaths } from '../../shared/agent-hook-listener/configuration/agent-hook-types'

const { homedirMock } = vi.hoisted(() => ({ homedirMock: vi.fn<() => string>() }))

vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof NodeOs>('node:os')
  return { ...actual, homedir: homedirMock }
})

// A locally built binary must not decide which hook form these tests see.
const bundledHookBinary = vi.hoisted((): { path: string | null } => ({ path: null }))
vi.mock('../agent-hooks/installation/commands/native-hook-executable', async (importOriginal) => ({
  ...(await importOriginal<typeof NativeHookExecutable>()),
  resolveBundledNativeHookExecutable: () => bundledHookBinary.path
}))

import { kiroHookService } from './hook-service'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import { getKiroManagedScriptPath } from './hook-settings'
import { getKiroStandaloneHooksFilePath } from './standalone-hook-settings'

describe('KiroHookService.getStatus on V3-only installs', () => {
  let home: string

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'orca-kiro-standalone-'))
    homedirMock.mockReturnValue(home)
    vi.stubEnv('KIRO_HOME', join(home, '.kiro'))
  })

  afterEach(() => {
    bundledHookBinary.path = null
    vi.unstubAllEnvs()
    rmSync(home, { recursive: true, force: true })
  })

  it('keeps a partial standalone hooks file in uninstall scope and reports a missing script', () => {
    kiroHookService.install()
    const standalonePath = getKiroStandaloneHooksFilePath()
    const file = JSON.parse(readFileSync(standalonePath, 'utf-8'))
    writeFileSync(standalonePath, JSON.stringify({ ...file, hooks: file.hooks.slice(1) }))
    unlinkSync(getKiroManagedScriptPath())

    const status = kiroHookService.getStatus()
    expect(status.state).toBe('partial')
    expect(status.managedHooksPresent).toBe(true)
    expect(getAgentHookConfigPaths(status)).toContain(standalonePath)
    expect(status.detail).toContain('Managed hook script missing')
  })

  it('reports a missing hook binary next to a broken agent file', () => {
    bundledHookBinary.path = join(home, 'bundled-hook')
    writeFileSync(bundledHookBinary.path, 'native-binary')
    kiroHookService.install()
    unlinkSync(getInstalledNativeHookExecutablePath())
    expect(kiroHookService.getStatus()).toMatchObject({
      state: 'partial',
      managedHooksPresent: true,
      detail: expect.stringContaining('Managed native hook executable is missing')
    })

    const agentPath = join(home, '.kiro', 'agents', 'broken.json')
    mkdirSync(dirname(agentPath), { recursive: true })
    writeFileSync(agentPath, '{')
    expect(kiroHookService.getStatus()).toMatchObject({
      state: 'error',
      failureKind: 'parse',
      detail: expect.stringContaining('Managed native hook executable is missing')
    })
  })
})
