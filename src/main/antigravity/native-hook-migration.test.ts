import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type * as Os from 'node:os'
import type * as ManagedHookScriptRefresh from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import type * as NativeHookExecutable from '../agent-hooks/installation/commands/native-hook-executable'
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
vi.mock('../agent-hooks/installation/commands/native-hook-executable', async (original) => {
  const mod = await original<typeof NativeHookExecutable>()
  return {
    ...mod,
    resolveBundledNativeHookExecutable: () => bundled.path,
    resolveBundledNativeHookExecutableAsync: async () => bundled.path
  }
})
// Wraps the last step of publishing; mocking the publish module itself would outlive resetModules.
vi.mock('../agent-hooks/installation/scripts/managed-hook-script-refresh', async (original) => {
  const mod = await original<typeof ManagedHookScriptRefresh>()
  return {
    ...mod,
    restoreManagedScript: async (...args: Parameters<typeof mod.restoreManagedScript>) => {
      await mod.restoreManagedScript(...args)
      publishing.onPublished?.()
    }
  }
})

import { ConcurrentFileEditError } from '../filesystem/concurrent-file-edit-guard'
import { AntigravityHookService } from './hook-service'

const hooksPath = (): string => join(home.dir, '.gemini', 'config', 'hooks.json')
const tuiSettingsPath = (): string => join(home.dir, '.gemini', 'antigravity-cli', 'settings.json')
const agentHooksDir = (): string => join(home.dir, '.orca', 'agent-hooks')
const binaryPath = (): string => join(agentHooksDir(), 'orca-agent-hook')

const USER_HOOK = { type: 'command', command: '/usr/local/bin/user-hook.sh' }

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function collectCommands(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(collectCommands)
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return [
      ...(typeof record.command === 'string' ? [record.command] : []),
      ...Object.entries(record)
        .filter(([key]) => key !== 'command')
        .flatMap(([, child]) => collectCommands(child))
    ]
  }
  return []
}

function seedLegacyArtifacts(): void {
  mkdirSync(agentHooksDir(), { recursive: true })
  for (const name of [
    'antigravity-hook.sh',
    'antigravity-hook.cmd',
    'antigravity-pre-invocation.cmd',
    'antigravity-post-invocation.cmd',
    'antigravity-stop.cmd',
    'antigravity-pre-tool-use.cmd',
    'antigravity-post-tool-use.cmd',
    'antigravity-hook-post.cjs',
    'antigravity-tui-state.sh',
    'antigravity-tui-state.cmd'
  ]) {
    writeFileSync(join(agentHooksDir(), name), 'legacy')
  }
}

const LEGACY_FILES = [
  'antigravity-hook.sh',
  'antigravity-hook.cmd',
  'antigravity-stop.cmd',
  'antigravity-hook-post.cjs',
  'antigravity-tui-state.sh',
  'antigravity-tui-state.cmd'
]
const intactLegacyFiles = (): string[] =>
  LEGACY_FILES.filter((name) => {
    const path = join(agentHooksDir(), name)
    return existsSync(path) && readFileSync(path, 'utf8') === 'legacy'
  })

/** A fresh module graph is what the next app start sees. */
async function restartedService(): Promise<AntigravityHookService> {
  vi.resetModules()
  return new (await import('./hook-service')).AntigravityHookService()
}

function sourceBinary(): string {
  const source = join(home.dir, 'fixtures', 'orca-agent-hook')
  mkdirSync(join(source, '..'), { recursive: true })
  writeFileSync(source, 'native-hook-binary')
  return source
}

beforeEach(() => {
  home.dir = mkdtempSync(join(tmpdir(), 'orca-antigravity-native-hooks-'))
  vi.stubEnv('ORCA_AGENT_HOOK_BIN', '')
  bundled.path = null
  publishing.onPublished = null
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home.dir, { recursive: true, force: true })
})

describe('Antigravity native agent-hook migration', () => {
  it('falls back to legacy scripts when no bundled binary is available', async () => {
    const service = new AntigravityHookService()
    writeJson(hooksPath(), {
      userSetting: 'kept',
      'orca-status': { Stop: [USER_HOOK] }
    })

    const status = await service.install()

    expect(status.state).toBe('installed')
    expect(existsSync(join(agentHooksDir(), 'antigravity-hook.sh'))).toBe(true)
    expect(existsSync(join(agentHooksDir(), 'antigravity-tui-state.sh'))).toBe(true)
    expect(readFileSync(hooksPath(), 'utf8')).toContain('antigravity-hook.sh')
    expect(readFileSync(tuiSettingsPath(), 'utf8')).toContain('antigravity-tui-state.sh')
    expect(service.getStatus().state).toBe('installed')
  })

  it('installs native commands and keeps the legacy scripts and TUI helper', async () => {
    const service = new AntigravityHookService()
    seedLegacyArtifacts()
    writeJson(hooksPath(), {
      userSetting: 'kept',
      'orca-status': { Stop: [USER_HOOK] }
    })
    const source = sourceBinary()
    bundled.path = source
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)

    const status = await service.install()

    expect(status.state).toBe('installed')
    expect(readFileSync(binaryPath(), 'utf8')).toBe('native-hook-binary')
    const config = JSON.parse(readFileSync(hooksPath(), 'utf8'))
    expect(config.userSetting).toBe('kept')
    expect(
      config['orca-status'].Stop.some(
        (entry: { command?: string }) => entry.command === USER_HOOK.command
      )
    ).toBe(true)
    const commands = collectCommands(config['orca-status'])
    expect(
      commands.some(
        (command) =>
          command.startsWith('/bin/sh -c ') &&
          command.includes('orca-agent-hook" antigravity PreInvocation')
      )
    ).toBe(true)
    expect(
      commands.some(
        (command) =>
          command.startsWith('/bin/sh -c ') &&
          command.includes('orca-agent-hook" antigravity Stop') &&
          command.includes('{"decision":""}')
      )
    ).toBe(true)
    expect(
      commands.some(
        (command) =>
          command.startsWith('/bin/sh -c ') &&
          command.includes('orca-agent-hook" antigravity PreToolUse') &&
          !command.includes('printf')
      )
    ).toBe(true)
    expect(
      commands.filter((command) => command.includes(String.raw`printf '\''{}\n'\''; `)).length
    ).toBe(3)
    expect(readJson(tuiSettingsPath()).title).toEqual(
      expect.objectContaining({
        command: expect.stringMatching(/^\/bin\/sh -c .*orca-agent-hook" antigravity-tui-state/)
      })
    )
    expect(intactLegacyFiles()).toEqual(LEGACY_FILES)

    rmSync(binaryPath())
    bundled.path = null
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', '')
    const missing = service.getStatus()
    expect(missing.state).toBe('partial')
    expect(missing.detail).toContain('native hook executable is missing')
  })

  it('upgrades legacy entries and the TUI callback in place while preserving user hooks and async', async () => {
    const service = new AntigravityHookService()
    writeJson(hooksPath(), {
      userSetting: 'kept',
      'orca-status': { Stop: [USER_HOOK] }
    })
    expect((await service.install()).state).toBe('installed')
    seedLegacyArtifacts()
    const legacyConfig = JSON.parse(readFileSync(hooksPath(), 'utf8'))
    const managedStop = legacyConfig['orca-status'].Stop.find((entry: { command?: string }) =>
      entry.command?.includes('antigravity-hook.sh')
    )
    expect(managedStop).toBeDefined()
    managedStop.async = true
    writeJson(hooksPath(), legacyConfig)

    const source = sourceBinary()
    bundled.path = source
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)
    await service.refreshManagedScripts()

    const config = JSON.parse(readFileSync(hooksPath(), 'utf8'))
    expect(config.userSetting).toBe('kept')
    expect(config['orca-status'].Stop).toEqual(
      expect.arrayContaining([expect.objectContaining({ command: USER_HOOK.command })])
    )
    const nativeCommands = collectCommands(config['orca-status'])
    expect(
      nativeCommands.some((command) => command.includes('orca-agent-hook" antigravity Stop'))
    ).toBe(true)
    expect(nativeCommands.some((command) => command.includes('antigravity-hook.sh'))).toBe(false)
    expect(
      config['orca-status'].Stop.some(
        (entry: { command?: string; async?: boolean }) =>
          entry.command?.includes('orca-agent-hook" antigravity Stop') && entry.async === true
      )
    ).toBe(true)
    expect(readJson(tuiSettingsPath()).title).toEqual(
      expect.objectContaining({
        command: expect.stringContaining('orca-agent-hook" antigravity-tui-state')
      })
    )
    expect(readFileSync(tuiSettingsPath(), 'utf8')).not.toContain('antigravity-tui-state.sh')
    expect(service.getStatus().state).toBe('installed')

    // Sessions started before the rewrite still run the legacy commands, across Orca restarts too.
    const readConfigs = () =>
      [hooksPath(), tuiSettingsPath()].map((path) => readFileSync(path, 'utf8'))
    const refreshed = readConfigs()
    await (await restartedService()).refreshManagedScripts()
    expect(readConfigs()).toEqual(refreshed)
    // install rebuilds its own entries, so the hand-added async flag goes; later starts are stable.
    expect((await (await restartedService()).install()).state).toBe('installed')
    const settled = readConfigs()
    expect(settled.join()).not.toMatch(/antigravity-(?:hook|tui-state)\.sh/)
    const restarted = await restartedService()
    await restarted.refreshManagedScripts()
    expect((await restarted.install()).state).toBe('installed')
    expect(readConfigs()).toEqual(settled)
    expect(intactLegacyFiles()).toEqual(LEGACY_FILES)
  })

  it('keeps legacy scripts when install itself converts the config', async () => {
    const service = new AntigravityHookService()
    await service.install()
    seedLegacyArtifacts()
    bundled.path = sourceBinary()

    expect((await service.install()).state).toBe('installed')
    expect(readFileSync(hooksPath(), 'utf8')).toContain('orca-agent-hook')
    await (await restartedService()).install()
    expect(intactLegacyFiles()).toEqual(LEGACY_FILES)
  })

  it('refresh does not create a config folder because of leftover legacy scripts', async () => {
    seedLegacyArtifacts()
    rmSync(join(home.dir, '.gemini'), { recursive: true, force: true })
    bundled.path = sourceBinary()

    await new AntigravityHookService().refreshManagedScripts()

    expect(existsSync(join(home.dir, '.gemini'))).toBe(false)
  })

  it('keeps native entries when the bundled binary cannot replace an older one', async () => {
    const service = new AntigravityHookService()
    writeJson(hooksPath(), { 'orca-status': { Stop: [USER_HOOK] } })
    bundled.path = sourceBinary()
    await service.install()
    writeFileSync(binaryPath(), 'older-binary')
    const before = [hooksPath(), tuiSettingsPath()].map((path) => readFileSync(path, 'utf8'))
    expect(before[0]).toContain('orca-agent-hook')
    bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')

    await service.refreshManagedScripts()

    expect([hooksPath(), tuiSettingsPath()].map((path) => readFileSync(path, 'utf8'))).toEqual(
      before
    )
    expect(existsSync(join(agentHooksDir(), 'antigravity-hook.sh'))).toBe(false)
  })

  it('stays on legacy hooks when the bundled binary cannot replace an older one', async () => {
    const service = new AntigravityHookService()
    await service.install()
    writeFileSync(binaryPath(), 'older-binary')
    const before = readFileSync(hooksPath(), 'utf8')
    bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')

    await service.refreshManagedScripts()

    expect(readFileSync(hooksPath(), 'utf8')).toBe(before)
    expect(existsSync(join(agentHooksDir(), 'antigravity-hook.sh'))).toBe(true)
  })

  it('keeps a config edit made while refresh publishes the binary', async () => {
    const service = new AntigravityHookService()
    writeJson(hooksPath(), { 'orca-status': { Stop: [USER_HOOK] } })
    await service.install()
    bundled.path = sourceBinary()
    publishing.onPublished = () => {
      publishing.onPublished = null
      const text = readFileSync(hooksPath(), 'utf8')
      writeFileSync(hooksPath(), text.replace('user-hook.sh', 'edited-hook.sh'))
    }

    await expect(service.refreshManagedScripts()).rejects.toThrow(ConcurrentFileEditError)

    expect(readFileSync(hooksPath(), 'utf8')).toContain('edited-hook.sh')
  })

  it('removes native and legacy entries without deleting the shared binary', async () => {
    const service = new AntigravityHookService()
    writeJson(hooksPath(), {
      userSetting: 'kept',
      'orca-status': { Stop: [USER_HOOK] }
    })
    const source = sourceBinary()
    bundled.path = source
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)
    expect((await service.install()).state).toBe('installed')
    expect(existsSync(binaryPath())).toBe(true)

    const status = await service.remove()

    expect(status.state).toBe('not_installed')
    const config = JSON.parse(readFileSync(hooksPath(), 'utf8'))
    expect(config).toEqual({
      userSetting: 'kept',
      'orca-status': { Stop: [USER_HOOK] }
    })
    expect(existsSync(binaryPath())).toBe(true)
    const tuiSettings = JSON.parse(readFileSync(tuiSettingsPath(), 'utf8'))
    expect(tuiSettings.title).toBeUndefined()
  })
})
