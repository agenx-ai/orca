import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type * as Os from 'node:os'
import type * as ManagedHookScriptRefresh from '../../../agent-hooks/installation/scripts/managed-hook-script-refresh'
import type * as NativeHookExecutable from '../../../agent-hooks/installation/commands/native-hook-executable'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const home = vi.hoisted(() => ({ dir: '' }))
const bundled = vi.hoisted((): { path: string | null } => ({ path: null }))
const publishing = vi.hoisted((): { onPublished: (() => void) | null } => ({ onPublished: null }))
vi.mock('node:os', async (original) => {
  const os = await original<typeof Os>()
  return { ...os, homedir: () => home.dir }
})
vi.mock('../../../agent-hooks/installation/commands/native-hook-executable', async (original) => {
  const mod = await original<typeof NativeHookExecutable>()
  return {
    ...mod,
    resolveBundledNativeHookExecutable: () => bundled.path,
    resolveBundledNativeHookExecutableAsync: async () => bundled.path
  }
})
// Wraps the last step of publishing; mocking the publish module itself would outlive resetModules.
vi.mock(
  '../../../agent-hooks/installation/scripts/managed-hook-script-refresh',
  async (original) => {
    const mod = await original<typeof ManagedHookScriptRefresh>()
    return {
      ...mod,
      restoreManagedScript: async (...args: Parameters<typeof mod.restoreManagedScript>) => {
        await mod.restoreManagedScript(...args)
        publishing.onPublished?.()
      }
    }
  }
)

const hookPasses = vi.hoisted((): { modes: string[] } => ({ modes: [] }))
vi.mock('../../trust/project-trust/codex-project-trust-worker-client', () => ({
  runCodexHookPassOnTrustWorker: async (request: Parameters<typeof runCodexHookPassRequest>[0]) => {
    hookPasses.modes.push(request.mode)
    return runCodexHookPassRequest(request)
  }
}))

import { CodexHookService } from './codex-hook-service-implementation'
import { runCodexHookPassRequest } from './codex-hook-pass-worker'
import * as hashLookup from '../../trust/hooks/codex-hook-hash-lookup'
import { stripCodexManagedHookEffects } from './codex-hook-managed-strip'
import {
  buildCodexHookCommand,
  buildLegacyCodexHookCommand,
  buildNativeCodexHookCommand
} from '../definitions/codex-hook-command-form'
import {
  buildCodexManagedHook,
  CODEX_EVENTS,
  computeOrcaCodexHookHashes,
  getManagedScriptPath
} from '../definitions/codex-hook-definition'
import { writeCodexHookInstallEffects } from './codex-hook-install-effects'
import { publishCodexNativeHookExecutable } from '../definitions/codex-hook-native-executable'
import { installManagedHooksIntoWslRuntime } from './codex-hook-wsl-runtime'
import { reconcileRealHomeCodexHookEntries } from '../reconciliation/codex-real-home-hook-install'
import { readCodexHookHomeStatus } from '../reconciliation/codex-hook-status'
import { readHooksJson } from '../../../agent-hooks/installation/configuration/hooks-json-read'
import { readHookTrustEntries } from '../../trust/toml/config-toml-trust'

const systemHome = (): string => join(home.dir, '.codex')
const managedHome = (): string => join(home.dir, 'userData', 'codex-runtime-home', 'home')
const agentHooksDir = (): string => join(home.dir, '.orca', 'agent-hooks')
const onWindows = process.platform === 'win32'
const binaryName = onWindows ? 'orca-agent-hook.exe' : 'orca-agent-hook'
const scriptName = onWindows ? 'codex-hook.cmd' : 'codex-hook.sh'
const binaryPath = (): string => join(agentHooksDir(), binaryName)
const nativeCommand = (): string => buildNativeCodexHookCommand(getManagedScriptPath())

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

const intactGlobalScripts = (): string[] =>
  ['codex-hook.sh', 'codex-hook.cmd'].filter((name) => {
    const path = join(agentHooksDir(), name)
    return existsSync(path) && readFileSync(path, 'utf8') === 'legacy'
  })

function seedGlobalScripts(): void {
  mkdirSync(agentHooksDir(), { recursive: true })
  writeFileSync(join(agentHooksDir(), 'codex-hook.sh'), 'legacy')
  writeFileSync(join(agentHooksDir(), 'codex-hook.cmd'), 'legacy')
}

function codexCommands(home: string): string[] {
  return Object.values(readHooksJson(join(home, 'hooks.json'))?.hooks ?? {})
    .flat()
    .flatMap((definition) => definition.hooks ?? [])
    .map((hook) => hook.command)
}

/** A fresh module graph is what the next app start sees. */
async function restartedService(): Promise<CodexHookService> {
  vi.resetModules()
  return new (await import('./codex-hook-service-implementation')).CodexHookService()
}

function sourceBinary(): string {
  const source = join(home.dir, 'fixtures', 'orca-agent-hook')
  mkdirSync(dirname(source), { recursive: true })
  writeFileSync(source, 'codex-native-binary')
  return source
}

function legacyConfig(): Record<string, unknown> {
  const legacy = buildLegacyCodexHookCommand(getManagedScriptPath())
  return {
    hooks: {
      Stop: [
        { hooks: [buildCodexManagedHook(legacy, 'Stop')] },
        { hooks: [{ type: 'command', command: '/usr/local/bin/user-stop.sh' }] }
      ]
    }
  }
}

function nativeConfig(): Record<string, unknown> {
  return { hooks: { Stop: [{ hooks: [buildCodexManagedHook(nativeCommand(), 'Stop')] }] } }
}

/** Codex has answered, so launch preparation may reuse a finished pass. */
function answerWithNativeHashes(): void {
  const answer = {
    kind: 'hashes' as const,
    codexVersion: '1',
    hashes: computeOrcaCodexHookHashes(nativeCommand())
  }
  vi.spyOn(hashLookup, 'resolveCodexHookAnswerForLaunch').mockResolvedValue(answer)
  vi.spyOn(hashLookup, 'readKnownCodexHookAnswer').mockReturnValue(answer)
}

beforeEach(() => {
  hookPasses.modes = []
  home.dir = mkdtempSync(join(tmpdir(), 'orca-codex-native-hooks-'))
  vi.stubEnv('ORCA_AGENT_HOOK_BIN', '')
  vi.stubEnv('ORCA_USER_DATA_PATH', join(home.dir, 'userData'))
  bundled.path = null
  publishing.onPublished = null
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  rmSync(home.dir, { recursive: true, force: true })
})

describe('Codex native agent-hook migration', () => {
  it('builds form 4 native commands and keeps legacy form 2 available', () => {
    const source = sourceBinary()
    bundled.path = source
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)
    expect(buildCodexHookCommand(getManagedScriptPath(), 'linux')).toBe(
      ': orca-agent-hook-form=4; b="${ORCA_AGENT_HOOK_ROOT:+${ORCA_AGENT_HOOK_ROOT}/agent-hooks/orca-agent-hook}"; [ -x "${b:=${HOME-}/.orca/agent-hooks/orca-agent-hook}" ] && "$b" codex || [ $? -ge 128 ] || { { command -p cat 2>/dev/null || cat; } >/dev/null 2>&1 || :; }'
    )
    expect(buildLegacyCodexHookCommand(getManagedScriptPath(), 'linux')).toContain(
      'orca-agent-hook-form=2'
    )
    expect(
      buildCodexHookCommand('C:\\Users\\dev\\.orca\\agent-hooks\\codex-hook.cmd', 'win32')
    ).toBe('C:/Users/dev/.orca/agent-hooks/orca-agent-hook.exe codex')
    expect(
      buildCodexHookCommand('C:\\Users\\Jane & Doe\\.orca\\agent-hooks\\codex-hook.cmd', 'win32', {
        SystemRoot: 'C:\\Windows'
      })
    ).toBe(
      'C:\\Windows\\System32\\cmd.exe --% /d /v:off /c @"C:/Users/Jane & Doe/.orca/agent-hooks/orca-agent-hook.exe" codex'
    )
    bundled.path = null
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', '')
    expect(buildCodexHookCommand(getManagedScriptPath(), 'linux')).toContain(
      'orca-agent-hook-form=2'
    )
  })

  it('upgrades real-home legacy entries and trust during refresh, preserving user hooks', async () => {
    writeJson(join(systemHome(), 'hooks.json'), legacyConfig())
    mkdirSync(agentHooksDir(), { recursive: true })
    writeFileSync(join(agentHooksDir(), 'codex-hook.sh'), 'legacy')
    writeFileSync(join(agentHooksDir(), 'codex-hook.cmd'), 'legacy')
    mkdirSync(join(systemHome(), '.orca', 'agent-hooks'), { recursive: true })
    writeFileSync(join(systemHome(), '.orca', 'agent-hooks', scriptName), 'legacy')
    writeFileSync(join(systemHome(), 'config.toml'), 'model = "gpt-5"\n')
    const source = sourceBinary()
    bundled.path = source
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)
    const service = new CodexHookService()

    await service.refreshManagedScripts()

    const config = readHooksJson(join(systemHome(), 'hooks.json'))
    expect(config).not.toBeNull()
    const stopHooks = (config!.hooks?.Stop ?? []).flatMap((definition) => definition.hooks ?? [])
    expect(stopHooks.some((hook) => hook.command === nativeCommand())).toBe(true)
    expect(stopHooks.some((hook) => hook.command === '/usr/local/bin/user-stop.sh')).toBe(true)
    expect(stopHooks.some((hook) => hook.command?.includes(scriptName))).toBe(false)
    expect(existsSync(binaryPath())).toBe(true)
    expect(existsSync(join(systemHome(), '.orca', 'agent-hooks', binaryName))).toBe(true)
    expect(readHookTrustEntries(join(systemHome(), 'config.toml')).size).toBeGreaterThan(0)
    expect(readFileSync(join(systemHome(), 'config.toml'), 'utf8')).toContain('model = "gpt-5"')

    const installed = service.getStatus()
    expect(installed.state).toBe('installed')

    rmSync(binaryPath())
    bundled.path = null
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', '')
    const missing = service.getStatus()
    expect(missing.state).toBe('partial')
    expect(missing.detail).toContain('Managed native hook executable is missing')
  })

  it('keeps legacy scripts over refresh, install and later starts', async () => {
    writeJson(join(systemHome(), 'hooks.json'), legacyConfig())
    writeJson(join(managedHome(), 'hooks.json'), legacyConfig())
    seedGlobalScripts()
    const homeScript = join(managedHome(), '.orca', 'agent-hooks', scriptName)
    mkdirSync(dirname(homeScript), { recursive: true })
    writeFileSync(homeScript, 'legacy')
    bundled.path = sourceBinary()
    const service = new CodexHookService()

    await service.refreshManagedScripts()
    expect(codexCommands(managedHome())).toContain(nativeCommand())
    expect(writeCodexHookInstallEffects(managedHome(), computeOrcaCodexHookHashes()).kind).toBe(
      'written'
    )
    const settled = [systemHome(), managedHome()].map((dir) =>
      readFileSync(join(dir, 'hooks.json'), 'utf8')
    )
    for (let start = 0; start < 2; start++) {
      await (await restartedService()).refreshManagedScripts()
    }
    expect(intactGlobalScripts()).toEqual(['codex-hook.sh', 'codex-hook.cmd'])
    expect(readFileSync(homeScript, 'utf8')).toBe('legacy')
    expect(
      [systemHome(), managedHome()].map((dir) => readFileSync(join(dir, 'hooks.json'), 'utf8'))
    ).toEqual(settled)
  })

  it('leaves the home legacy script alone when install itself converts the config', () => {
    writeJson(join(managedHome(), 'hooks.json'), legacyConfig())
    const homeScript = join(managedHome(), '.orca', 'agent-hooks', scriptName)
    mkdirSync(dirname(homeScript), { recursive: true })
    writeFileSync(homeScript, 'legacy')
    bundled.path = sourceBinary()

    writeCodexHookInstallEffects(managedHome(), computeOrcaCodexHookHashes())

    expect(codexCommands(managedHome())).toContain(nativeCommand())
    expect(existsSync(homeScript)).toBe(true)
  })

  it('keeps the global scripts when only a desktop account home still runs them', async () => {
    const accountConfig = join(home.dir, 'userData', 'codex-accounts', 'acct-1', 'home/hooks.json')
    writeJson(accountConfig, legacyConfig())
    writeJson(join(systemHome(), 'hooks.json'), nativeConfig())
    seedGlobalScripts()
    bundled.path = sourceBinary()
    const before = readFileSync(accountConfig, 'utf8')

    await new CodexHookService().refreshManagedScripts()
    await (await restartedService()).refreshManagedScripts()

    expect(intactGlobalScripts()).toEqual(['codex-hook.sh', 'codex-hook.cmd'])
    expect(readFileSync(accountConfig, 'utf8')).toBe(before)
  })

  it('refresh does not recreate a removed Codex home because of leftover legacy scripts', async () => {
    seedGlobalScripts()
    bundled.path = sourceBinary()

    await new CodexHookService().refreshManagedScripts()
    await (await restartedService()).refreshManagedScripts()

    expect(existsSync(systemHome())).toBe(false)
    expect(readFileSync(binaryPath(), 'utf8')).toBe('codex-native-binary')
  })

  it('refresh leaves a removed Codex home alone when only the installed global binary is available', async () => {
    seedGlobalScripts()
    writeFileSync(binaryPath(), 'installed-binary')

    await new CodexHookService().refreshManagedScripts()

    expect(existsSync(systemHome())).toBe(false)
  })

  it('refresh keeps native entries when the binary cannot be replaced', async () => {
    const configPath = join(systemHome(), 'hooks.json')
    writeJson(configPath, nativeConfig())
    mkdirSync(agentHooksDir(), { recursive: true })
    writeFileSync(binaryPath(), 'older-binary')
    const before = readFileSync(configPath, 'utf8')
    bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')

    await new CodexHookService().refreshManagedScripts()

    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('stays on legacy hooks when the bundled binary cannot replace an older one', async () => {
    writeJson(join(systemHome(), 'hooks.json'), legacyConfig())
    seedGlobalScripts()
    writeFileSync(binaryPath(), 'older-binary')
    const before = codexCommands(systemHome())
    bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')

    await new CodexHookService().refreshManagedScripts()

    expect(codexCommands(systemHome())).toEqual(before)
    expect(existsSync(getManagedScriptPath())).toBe(true)
  })

  it('keeps a config edit made while refresh publishes the binary', async () => {
    const configPath = join(systemHome(), 'hooks.json')
    writeJson(configPath, legacyConfig())
    bundled.path = sourceBinary()
    publishing.onPublished = () => {
      publishing.onPublished = null
      const text = readFileSync(configPath, 'utf8')
      writeFileSync(configPath, text.replace('user-stop.sh', 'edited-stop.sh'))
    }

    await new CodexHookService().refreshManagedScripts()

    expect(codexCommands(systemHome())).toEqual([nativeCommand(), '/usr/local/bin/edited-stop.sh'])
  })

  it('installs legacy hooks into a managed home when the bundled binary cannot be installed', () => {
    bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')
    const hashes = computeOrcaCodexHookHashes()

    expect(writeCodexHookInstallEffects(managedHome(), hashes).kind).toBe('written')

    const legacy = buildLegacyCodexHookCommand(getManagedScriptPath())
    expect(codexCommands(managedHome())).toEqual(CODEX_EVENTS.map(() => legacy))
    expect(readFileSync(getManagedScriptPath(), 'utf8')).toMatch(
      onWindows ? /^@echo off\r\n/ : /^#!\/bin\/sh/
    )
    const trusted = [...readHookTrustEntries(join(managedHome(), 'config.toml')).values()].map(
      (entry) => entry.trustedHash
    )
    expect(trusted.sort()).toEqual(Object.values(computeOrcaCodexHookHashes(legacy)).sort())
    // Codex answered for the native command; the legacy entry is still approved.
    expect(
      readCodexHookHomeStatus(managedHome(), { kind: 'hashes', codexVersion: '1', hashes }).state
    ).toBe('installed')
  })

  it('installs legacy hooks into the real home when the bundled binary cannot be installed', async () => {
    bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')

    await reconcileRealHomeCodexHookEntries({
      hashes: null,
      isEnabled: () => true,
      convertOlderForms: true
    })

    const legacy = buildLegacyCodexHookCommand(getManagedScriptPath())
    expect(codexCommands(systemHome())).toEqual(CODEX_EVENTS.map(() => legacy))
    expect(existsSync(getManagedScriptPath())).toBe(true)
  })

  it('installs native commands through the service and removes only its entries', async () => {
    writeJson(join(managedHome(), 'hooks.json'), legacyConfig())
    writeJson(join(systemHome(), 'hooks.json'), legacyConfig())
    bundled.path = sourceBinary()
    answerWithNativeHashes()
    const service = new CodexHookService()

    expect((await service.install(managedHome())).state).toBe('installed')

    const user = '/usr/local/bin/user-stop.sh'
    expect(codexCommands(managedHome()).filter((command) => command !== user)).toEqual(
      CODEX_EVENTS.map(nativeCommand)
    )
    expect(codexCommands(managedHome())).toContain(user)
    expect(readFileSync(binaryPath(), 'utf8')).toBe('codex-native-binary')
    expect(existsSync(getManagedScriptPath())).toBe(false)

    // Off also takes a legacy entry an older Orca left behind.
    const mixed = readHooksJson(join(managedHome(), 'hooks.json'))
    mixed!.hooks!.Stop.push({
      hooks: [buildCodexManagedHook(buildLegacyCodexHookCommand(getManagedScriptPath()), 'Stop')]
    })
    writeJson(join(managedHome(), 'hooks.json'), mixed)

    expect((await service.remove()).state).toBe('not_installed')

    expect(codexCommands(managedHome())).toEqual([user])
    expect(codexCommands(systemHome())).toEqual([user])
    expect(readFileSync(binaryPath(), 'utf8')).toBe('codex-native-binary')
  })

  it('retries the native binary at the next launch after falling back to legacy hooks', async () => {
    const service = new CodexHookService()
    const launch = () => service.installForLaunchPrep(managedHome(), true, () => true)
    answerWithNativeHashes()
    mkdirSync(systemHome(), { recursive: true })
    bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')
    await launch()
    await launch()
    hookPasses.modes = []

    // The second launch changed nothing on disk; only its unfinished pass keeps it from being reused.
    await launch()
    expect(hookPasses.modes).toEqual(['install'])
    expect(codexCommands(managedHome())).not.toContain(nativeCommand())

    bundled.path = sourceBinary()
    expect((await launch()).state).toBe('installed')
    expect(codexCommands(managedHome())).toEqual(CODEX_EVENTS.map(nativeCommand))
  })

  it('upgrades managed-home legacy entries and publishes the binary into that home', async () => {
    const configPath = join(managedHome(), 'hooks.json')
    writeJson(configPath, legacyConfig())
    mkdirSync(join(managedHome(), '.orca', 'agent-hooks'), { recursive: true })
    writeFileSync(join(managedHome(), '.orca', 'agent-hooks', scriptName), 'legacy')
    const source = sourceBinary()
    bundled.path = source
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)
    const service = new CodexHookService()

    await service.refreshManagedScripts()

    const config = readHooksJson(configPath)
    const stopHooks = (config!.hooks?.Stop ?? []).flatMap((definition) => definition.hooks ?? [])
    expect(stopHooks.some((hook) => hook.command === nativeCommand())).toBe(true)
    expect(stopHooks.some((hook) => hook.command === '/usr/local/bin/user-stop.sh')).toBe(true)
    expect(existsSync(join(managedHome(), '.orca', 'agent-hooks', binaryName))).toBe(true)
    expect(service.getStatus(managedHome()).state).toBe('installed')
  })

  it('recognizes legacy entries while native binary is available and removes both without deleting the binary', () => {
    const configPath = join(systemHome(), 'hooks.json')
    writeJson(configPath, legacyConfig())
    const source = sourceBinary()
    bundled.path = source
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)
    const service = new CodexHookService()

    const legacyStatus = service.getStatus()
    expect(legacyStatus.state).not.toBe('not_installed')
    expect(legacyStatus.managedHooksPresent).toBe(true)

    expect(stripCodexManagedHookEffects(systemHome(), [])).toEqual({
      kind: 'written',
      complete: true
    })
    const config = readHooksJson(configPath)
    const stopHooks = (config!.hooks?.Stop ?? []).flatMap((definition) => definition.hooks ?? [])
    expect(stopHooks.map((hook) => hook.command)).toEqual(['/usr/local/bin/user-stop.sh'])

    writeJson(join(managedHome(), 'hooks.json'), legacyConfig())
    writeCodexHookInstallEffects(managedHome(), computeOrcaCodexHookHashes())
    expect(codexCommands(managedHome())).toContain(nativeCommand())
    expect(stripCodexManagedHookEffects(managedHome(), [])).toEqual({
      kind: 'written',
      complete: true
    })
    expect(codexCommands(managedHome())).toEqual(['/usr/local/bin/user-stop.sh'])
    expect(readFileSync(binaryPath(), 'utf8')).toBe('codex-native-binary')
  })

  it.skipIf(process.platform === 'win32')(
    'publishes the binary into host homes but not into a UNC home',
    async () => {
      bundled.path = sourceBinary()
      const [hostHome, wslHome] = ['host', 'wsl'].map((name) => join(home.dir, name))
      mkdirSync(hostHome)
      mkdirSync(wslHome)
      // POSIX resolves a doubled leading slash to the same folder, so a write would show up here.
      await publishCodexNativeHookExecutable([hostHome, `/${wslHome}`], { createMissing: true })
      expect(existsSync(join(hostHome, '.orca', 'agent-hooks', 'orca-agent-hook'))).toBe(true)
      expect(existsSync(join(wslHome, '.orca'))).toBe(false)
    }
  )

  it.skipIf(process.platform === 'win32')(
    'keeps codex-hook.sh and its trust in a WSL runtime home while the host uses the binary',
    async () => {
      bundled.path = sourceBinary()
      const runtimeHome = join(home.dir, 'wsl-codex')
      mkdirSync(runtimeHome)
      const scriptPath = join(runtimeHome, '.orca', 'agent-hooks', 'codex-hook.sh')
      const configPath = join(runtimeHome, 'hooks.json')
      const status = await installManagedHooksIntoWslRuntime({
        configPath,
        tomlPath: join(runtimeHome, 'config.toml'),
        scriptPath,
        commandScriptPath: scriptPath,
        trustConfigPath: configPath,
        wslDistro: 'Ubuntu',
        linuxRuntimeHome: runtimeHome
      })
      expect(status?.state).toBe('installed')
      expect(existsSync(scriptPath)).toBe(true)
      expect(new Set(codexCommands(runtimeHome)).size).toBe(1)
      const [command] = codexCommands(runtimeHome)
      expect(command).toContain(scriptPath)
      expect(command).not.toContain('orca-agent-hook')
      expect(existsSync(join(runtimeHome, '.orca', 'agent-hooks', 'orca-agent-hook'))).toBe(false)
      expect(readHookTrustEntries(join(runtimeHome, 'config.toml')).size).toBe(CODEX_EVENTS.length)
    }
  )
})

describe.runIf(process.platform === 'win32')('Codex native agent-hook migration on Windows', () => {
  it('moves .cmd hooks to the exe on refresh and removes only its entries', async () => {
    const legacy = buildLegacyCodexHookCommand(getManagedScriptPath())
    const user = 'C:\\tools\\user-stop.cmd'
    writeJson(join(systemHome(), 'hooks.json'), {
      hooks: {
        Stop: [
          { hooks: [buildCodexManagedHook(legacy, 'Stop')] },
          { hooks: [{ type: 'command', command: user }] }
        ]
      }
    })
    seedGlobalScripts()
    writeFileSync(join(systemHome(), 'config.toml'), 'model = "gpt-5"\n')
    bundled.path = sourceBinary()
    const service = new CodexHookService()

    await service.refreshManagedScripts()

    const exe = join(agentHooksDir(), 'orca-agent-hook.exe')
    expect(readFileSync(exe, 'utf8')).toBe('codex-native-binary')
    expect(codexCommands(systemHome())).toEqual([
      buildNativeCodexHookCommand(getManagedScriptPath()),
      user
    ])
    expect(intactGlobalScripts()).toEqual(['codex-hook.sh', 'codex-hook.cmd'])

    await service.remove()
    expect(codexCommands(systemHome())).toEqual([user])
    expect(existsSync(exe)).toBe(true)
  })
})
