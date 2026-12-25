import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import type * as Os from 'node:os'
import type * as ManagedHookScriptRefresh from '../../agent-hooks/installation/scripts/managed-hook-script-refresh'
import type * as NativeHookExecutable from '../../agent-hooks/installation/commands/native-hook-executable'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'

const home = vi.hoisted(() => ({ dir: '' }))
const bundled = vi.hoisted((): { path: string | null } => ({ path: null }))
const publishing = vi.hoisted((): { onPublished: (() => void) | null } => ({ onPublished: null }))
vi.mock('node:os', async (original) => {
  const os = await original<typeof Os>()
  return { ...os, homedir: () => home.dir }
})
vi.mock('../../agent-hooks/installation/commands/native-hook-executable', async (original) => {
  const mod = await original<typeof NativeHookExecutable>()
  return {
    ...mod,
    resolveBundledNativeHookExecutable: () => bundled.path,
    resolveBundledNativeHookExecutableAsync: async () => bundled.path
  }
})
// Wraps the last step of publishing; mocking the publish module itself would outlive resetModules.
vi.mock('../../agent-hooks/installation/scripts/managed-hook-script-refresh', async (original) => {
  const mod = await original<typeof ManagedHookScriptRefresh>()
  return {
    ...mod,
    restoreManagedScript: async (...args: Parameters<typeof mod.restoreManagedScript>) => {
      await mod.restoreManagedScript(...args)
      publishing.onPublished?.()
    }
  }
})

import { claudeHookService } from '../hook-service'
import { getClaudeHookPluginDir } from './claude-hook-plugin'
import { openClaudeHookService } from '../../openclaude/hook-service'
import { qoderCnHookService, qoderHookService } from '../../qoder/hook-service'
import { qwenCodeHookService } from '../../qwen-code/hook-service'
import { codebuddyHookService } from '../../codebuddy/hook-service'
import type {
  HookCommandConfig,
  HooksConfig
} from '../../agent-hooks/installation/configuration/hook-config-schema'

type Service = typeof claudeHookService
type HookServiceOptions = Parameters<Service['install']>[0]

const FAMILY: { name: string; service: Service; scriptBaseName: string }[] = [
  { name: 'claude', service: claudeHookService, scriptBaseName: 'claude-hook' },
  { name: 'openclaude', service: openClaudeHookService, scriptBaseName: 'openclaude-hook' },
  { name: 'qoder', service: qoderHookService, scriptBaseName: 'qoder-hook' },
  { name: 'qoder-cn', service: qoderCnHookService, scriptBaseName: 'qoder-cn-hook' },
  { name: 'qwen-code', service: qwenCodeHookService, scriptBaseName: 'qwen-code-hook' },
  { name: 'codebuddy', service: codebuddyHookService, scriptBaseName: 'codebuddy-hook' }
]
const INSTALL_OPTIONS: HookServiceOptions = { claudeVersion: '2.1.261' }
// Only Claude is installed with a probed version, which selects its Windows exec form.
const installOptions = (name: string): HookServiceOptions =>
  name === 'claude' ? INSTALL_OPTIONS : {}

const onWindows = process.platform === 'win32'
const scriptExtension = onWindows ? '.cmd' : '.sh'

const agentHooksDir = (): string => join(home.dir, '.orca', 'agent-hooks')
const binaryPath = (): string =>
  join(agentHooksDir(), onWindows ? 'orca-agent-hook.exe' : 'orca-agent-hook')
const legacyScriptPaths = (base: string, name: string): string[] => [
  join(agentHooksDir(), `${base}.sh`),
  join(agentHooksDir(), `${base}.cmd`),
  ...(name === 'claude' ? [join(agentHooksDir(), 'claude-hook-impl.cmd')] : [])
]

/** The binary called for exactly this agent, in the shell, PowerShell or Windows exec form. */
const nativeInvocation = (agent: string): RegExp =>
  new RegExp(
    onWindows
      ? `agent-hooks[\\\\/]orca-agent-hook\\.exe(?: |'.*& \\$p )${agent}(?![\\w-])`
      : `agent-hooks/orca-agent-hook" ${agent}(?![\\w-])`
  )

/** A fresh module graph is what the next app start sees. */
async function restartedService(name: string): Promise<Service> {
  vi.resetModules()
  switch (name) {
    case 'claude':
      return (await import('../hook-service')).claudeHookService
    case 'openclaude':
      return (await import('../../openclaude/hook-service')).openClaudeHookService
    case 'qoder':
      return (await import('../../qoder/hook-service')).qoderHookService
    case 'qoder-cn':
      return (await import('../../qoder/hook-service')).qoderCnHookService
    case 'qwen-code':
      return (await import('../../qwen-code/hook-service')).qwenCodeHookService
    case 'codebuddy':
      return (await import('../../codebuddy/hook-service')).codebuddyHookService
    default:
      throw new Error(`No hook service for ${name}`)
  }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function readHooks(path: string): HooksConfig {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function sourceBinary(): string {
  const source = join(home.dir, 'fixtures', 'orca-agent-hook')
  mkdirSync(dirname(source), { recursive: true })
  writeFileSync(source, 'native-hook-binary')
  return source
}

function userHookConfig(): Record<string, unknown> {
  return {
    userSetting: 'kept',
    hooks: {
      PermissionRequest: [
        { hooks: [{ type: 'command', command: '/usr/local/bin/user-permission.sh' }] }
      ]
    }
  }
}

function invocationText(hook: HookCommandConfig | undefined): string {
  return [hook?.command, ...(Array.isArray(hook?.args) ? hook.args : [])].join(' ')
}

function findManagedHook(
  config: HooksConfig,
  eventName: string,
  scriptBaseName: string
): HookCommandConfig | undefined {
  return (config.hooks?.[eventName] ?? [])
    .flatMap((definition) => definition.hooks ?? [])
    .find((hook) => {
      const text = invocationText(hook)
      return (
        text.includes(`${scriptBaseName}${scriptExtension}`) || text.includes('orca-agent-hook')
      )
    })
}

beforeEach(() => {
  home.dir = mkdtempSync(join(tmpdir(), 'orca-family-a-native-hooks-'))
  setAppEnvironment({
    getPath: () => join(home.dir, 'userData'),
    getAppPath: () => join(home.dir, 'app'),
    getVersion: () => '0.0.0',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  vi.stubEnv('ORCA_AGENT_HOOK_BIN', '')
  vi.stubEnv('CLAUDE_CONFIG_DIR', '')
  vi.stubEnv('QWEN_HOME', '')
  vi.stubEnv('QWEN_CONFIG_DIR', '')
  bundled.path = null
  publishing.onPublished = null
})

afterEach(() => {
  vi.unstubAllEnvs()
  // Claude's plugin files are written in the background and can still hold the folder on Windows.
  removeTreeSync(home.dir)
})

describe('Family A native agent-hook migration', () => {
  it.each(FAMILY)(
    '$name falls back to legacy scripts when the bundled binary is unavailable',
    async ({ name, service, scriptBaseName }) => {
      const configPath = service.getStatus().configPath
      writeJson(configPath, userHookConfig())

      const status = await service.install(installOptions(name))

      expect(status.state).toBe('installed')
      expect(existsSync(join(agentHooksDir(), `${scriptBaseName}${scriptExtension}`))).toBe(true)
      const config = readHooks(configPath)
      expect(findManagedHook(config, 'PermissionRequest', scriptBaseName)?.command).toContain(
        `${scriptBaseName}${scriptExtension}`
      )
      expect(service.getStatus().state).toBe('installed')
      if (name === 'claude') {
        expect(existsSync(join(agentHooksDir(), `claude-statusline${scriptExtension}`))).toBe(true)
      }
    }
  )

  it.each(FAMILY)(
    '$name installs the native binary command, preserves user hooks, and never removes the shared binary',
    async ({ name, service, scriptBaseName }) => {
      const configPath = service.getStatus().configPath
      writeJson(configPath, userHookConfig())
      mkdirSync(agentHooksDir(), { recursive: true })
      for (const legacyPath of legacyScriptPaths(scriptBaseName, name)) {
        writeFileSync(legacyPath, 'legacy')
      }
      writeFileSync(join(agentHooksDir(), `claude-statusline${scriptExtension}`), 'legacy')
      const source = sourceBinary()
      bundled.path = source
      vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)

      const status = await service.install(installOptions(name))

      expect(status.state).toBe('installed')
      expect(readFileSync(binaryPath(), 'utf8')).toBe('native-hook-binary')
      const config = readHooks(configPath)
      expect(readJson(configPath).userSetting).toBe('kept')
      const managed = findManagedHook(config, 'PermissionRequest', scriptBaseName)
      expect(invocationText(managed)).toMatch(nativeInvocation(name))
      if (process.platform !== 'win32') {
        expect(findManagedHook(config, 'PreToolUse', scriptBaseName)?.timeout).toBe(30)
        expect(findManagedHook(config, 'PermissionRequest', scriptBaseName)?.timeout).toBe(130)
      }
      expect(
        (config.hooks?.PermissionRequest ?? [])
          .flatMap((definition) => definition.hooks ?? [])
          .some((hook) => hook.command === '/usr/local/bin/user-permission.sh')
      ).toBe(true)
      for (const legacyPath of legacyScriptPaths(scriptBaseName, name)) {
        expect(readFileSync(legacyPath, 'utf8')).toBe('legacy')
      }
      if (name === 'claude') {
        expect(readJson(configPath).statusLine).toEqual(
          expect.objectContaining({
            command: expect.stringMatching(nativeInvocation('claude-statusline'))
          })
        )
        if (process.platform !== 'win32') {
          expect(readJson(configPath)).toHaveProperty(
            'statusLine.command',
            expect.stringMatching(/\|\| \{ \{ command -p cat .*; \}$/)
          )
        }
        expect(existsSync(join(agentHooksDir(), `claude-statusline${scriptExtension}`))).toBe(true)
      }

      const removed = service.remove()
      expect(removed.state).toBe('not_installed')
      const afterRemove = readHooks(configPath)
      expect(findManagedHook(afterRemove, 'PermissionRequest', scriptBaseName)).toBeUndefined()
      expect(readFileSync(configPath, 'utf8')).toContain('/usr/local/bin/user-permission.sh')
      expect(existsSync(binaryPath())).toBe(true)
    }
  )

  it('leaves a status line the user owns alone through install, refresh and remove', async () => {
    const { service } = FAMILY.find(({ name }) => name === 'claude')!
    const configPath = service.getStatus().configPath
    const statusLine = { type: 'command', command: '~/my-status.sh', padding: 1 }
    writeJson(configPath, { ...userHookConfig(), statusLine })
    bundled.path = sourceBinary()

    expect((await service.install(INSTALL_OPTIONS)).state).toBe('installed')
    expect(readJson(configPath).statusLine).toEqual(statusLine)
    await service.refreshManagedScripts()
    expect(readJson(configPath).statusLine).toEqual(statusLine)
    expect(service.remove().state).toBe('not_installed')
    expect(readJson(configPath).statusLine).toEqual(statusLine)
  })

  it.each(FAMILY)(
    '$name upgrades legacy entries in place on refresh, preserving user hooks and async',
    async ({ name, service, scriptBaseName }) => {
      const configPath = service.getStatus().configPath
      writeJson(configPath, userHookConfig())
      expect((await service.install(installOptions(name))).state).toBe('installed')
      const legacyConfig = readHooks(configPath)
      const managed = findManagedHook(legacyConfig, 'PermissionRequest', scriptBaseName)
      expect(managed).toBeDefined()
      managed!.async = true
      writeJson(configPath, legacyConfig)
      if (name === 'claude') {
        writeFileSync(join(agentHooksDir(), 'claude-hook-impl.cmd'), 'legacy')
        writeFileSync(join(agentHooksDir(), 'claude-statusline.cmd'), 'legacy')
      }
      const legacyFiles = [
        join(agentHooksDir(), `${scriptBaseName}${scriptExtension}`),
        ...(name === 'claude'
          ? [`claude-statusline${scriptExtension}`, 'claude-hook-impl.cmd'].map((file) =>
              join(agentHooksDir(), file)
            )
          : [])
      ]
      const legacyContents = legacyFiles.map((path) => readFileSync(path, 'utf8'))

      const source = sourceBinary()
      bundled.path = source
      vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)
      await service.refreshManagedScripts()

      const config = readHooks(configPath)
      expect(readJson(configPath).userSetting).toBe('kept')
      expect(
        (config.hooks?.PermissionRequest ?? [])
          .flatMap((definition) => definition.hooks ?? [])
          .some((hook) => hook.command === '/usr/local/bin/user-permission.sh')
      ).toBe(true)
      const upgraded = findManagedHook(config, 'PermissionRequest', scriptBaseName)
      expect(invocationText(upgraded)).toMatch(nativeInvocation(name))
      // Only POSIX commands can carry the flag.
      expect(invocationText(upgraded).includes('--async')).toBe(!onWindows)
      expect(upgraded?.async).toBe(true)
      expect(upgraded?.timeout).toBe(10)
      expect(existsSync(binaryPath())).toBe(true)
      expect(service.getStatus().state).toBe('installed')
      if (name === 'claude') {
        expect(readJson(configPath).statusLine).toEqual(
          expect.objectContaining({
            command: expect.stringMatching(nativeInvocation('claude-statusline'))
          })
        )
        if (process.platform !== 'win32') {
          expect(readJson(configPath)).toHaveProperty(
            'statusLine.command',
            expect.stringMatching(/\|\| \{ \{ command -p cat .*; \}$/)
          )
        }
      }

      // Sessions started before the rewrite still run the legacy commands, across Orca restarts too.
      let settled = readFileSync(configPath, 'utf8')
      for (let start = 0; start < 2; start++) {
        const restarted = await restartedService(name)
        await restarted.refreshManagedScripts()
        expect((await restarted.install(installOptions(name))).state).toBe('installed')
        if (onWindows && name === 'claude' && start === 0) {
          // The first install knows the Claude version and moves the refreshed entry to exec form.
          settled = readFileSync(configPath, 'utf8')
        }
      }
      expect(
        invocationText(findManagedHook(readHooks(configPath), 'PermissionRequest', scriptBaseName))
      ).toMatch(nativeInvocation(name))
      expect(legacyFiles.map((path) => readFileSync(path, 'utf8'))).toEqual(legacyContents)
      expect(readFileSync(configPath, 'utf8')).toBe(settled)
    }
  )

  it.each(FAMILY)(
    '$name keeps the legacy script when install itself converts the config',
    async ({ name, service, scriptBaseName }) => {
      const configPath = service.getStatus().configPath
      const legacyScript = join(agentHooksDir(), `${scriptBaseName}${scriptExtension}`)
      await service.install(installOptions(name))
      const legacyContent = readFileSync(legacyScript, 'utf8')
      bundled.path = sourceBinary()

      expect((await service.install(installOptions(name))).state).toBe('installed')
      expect(readFileSync(configPath, 'utf8')).not.toContain(`${scriptBaseName}${scriptExtension}`)
      await (await restartedService(name)).install(installOptions(name))
      expect(readFileSync(legacyScript, 'utf8')).toBe(legacyContent)
    }
  )

  it.each(FAMILY)(
    '$name refresh adds no entries because of a leftover legacy script',
    async ({ service, scriptBaseName }) => {
      const configPath = service.getStatus().configPath
      writeJson(configPath, userHookConfig())
      mkdirSync(agentHooksDir(), { recursive: true })
      writeFileSync(join(agentHooksDir(), `${scriptBaseName}${scriptExtension}`), 'legacy')
      const before = readFileSync(configPath, 'utf8')
      bundled.path = sourceBinary()

      await service.refreshManagedScripts()

      expect(readFileSync(configPath, 'utf8')).toBe(before)
    }
  )

  it.each(FAMILY)(
    '$name refresh does not create a config folder because of a leftover legacy script',
    async ({ service, scriptBaseName }) => {
      mkdirSync(agentHooksDir(), { recursive: true })
      writeFileSync(join(agentHooksDir(), `${scriptBaseName}${scriptExtension}`), 'legacy')
      bundled.path = sourceBinary()
      const outsideOrca = () =>
        readdirSync(home.dir, { recursive: true, encoding: 'utf8' })
          .filter((path) => !path.startsWith('.orca'))
          .sort()
      const before = outsideOrca()

      await service.refreshManagedScripts()

      expect(outsideOrca()).toEqual(before)
    }
  )

  it.each(FAMILY)(
    '$name refresh keeps native entries when the binary cannot be replaced',
    async ({ name, service }) => {
      const configPath = service.getStatus().configPath
      bundled.path = sourceBinary()
      await service.install(installOptions(name))
      writeFileSync(binaryPath(), 'older-binary')
      const before = readFileSync(configPath, 'utf8')
      bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')

      await service.refreshManagedScripts()

      expect(readFileSync(configPath, 'utf8')).toBe(before)
    }
  )

  it.each(FAMILY)(
    '$name stays on legacy hooks when the bundled binary cannot replace an older one',
    async ({ name, service, scriptBaseName }) => {
      const configPath = service.getStatus().configPath
      await service.install(installOptions(name))
      writeFileSync(binaryPath(), 'older-binary')
      const before = readFileSync(configPath, 'utf8')
      bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')

      await service.refreshManagedScripts()

      expect(readFileSync(configPath, 'utf8')).toBe(before)
      expect(existsSync(join(agentHooksDir(), `${scriptBaseName}${scriptExtension}`))).toBe(true)
    }
  )

  it.each(FAMILY)(
    '$name keeps a config edit made while refresh publishes the binary',
    async ({ name, service, scriptBaseName }) => {
      const configPath = service.getStatus().configPath
      writeJson(configPath, userHookConfig())
      await service.install(installOptions(name))
      bundled.path = sourceBinary()
      publishing.onPublished = () => {
        publishing.onPublished = null
        const text = readFileSync(configPath, 'utf8')
        writeFileSync(configPath, text.replace('user-permission.sh', 'edited-permission.sh'))
      }

      await service.refreshManagedScripts()

      expect(readFileSync(configPath, 'utf8')).toContain('/usr/local/bin/edited-permission.sh')
      const managed = findManagedHook(readHooks(configPath), 'PermissionRequest', scriptBaseName)
      expect(invocationText(managed)).toMatch(nativeInvocation(name))
    }
  )

  it.each(FAMILY)(
    '$name reports partial when native entries remain but the shared binary is missing',
    async ({ name, service, scriptBaseName }) => {
      const configPath = service.getStatus().configPath
      writeJson(configPath, userHookConfig())
      const source = sourceBinary()
      bundled.path = source
      vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)
      expect((await service.install(installOptions(name))).state).toBe('installed')

      rmSync(binaryPath())
      bundled.path = null
      vi.stubEnv('ORCA_AGENT_HOOK_BIN', '')
      const status = service.getStatus()

      expect(status.state).toBe('partial')
      expect(status.detail).toContain(`Managed native hook executable is missing`)
      const managed = findManagedHook(readHooks(configPath), 'PermissionRequest', scriptBaseName)
      expect(invocationText(managed)).toMatch(nativeInvocation(name))
    }
  )

  it('upgrades an existing Claude hook plugin during refresh and keeps the async choice', async () => {
    const configPath = claudeHookService.getStatus().configPath
    const pluginHooks = join(
      getClaudeHookPluginDir(join(home.dir, 'userData')),
      'hooks',
      'hooks.json'
    )
    writeJson(configPath, userHookConfig())
    await claudeHookService.install(INSTALL_OPTIONS)
    await vi.waitFor(() => expect(readFileSync(pluginHooks, 'utf8')).toContain('claude-hook.'))
    const legacyConfig = readHooks(configPath)
    findManagedHook(legacyConfig, 'PermissionRequest', 'claude-hook')!.async = true
    writeJson(configPath, legacyConfig)
    const events = Object.keys(readHooks(pluginHooks).hooks ?? {})

    bundled.path = sourceBinary()
    await claudeHookService.refreshManagedScripts()

    await vi.waitFor(() => expect(readFileSync(pluginHooks, 'utf8')).toContain('orca-agent-hook'))
    const plugin = readHooks(pluginHooks)
    expect(Object.keys(plugin.hooks ?? {})).toEqual(events)
    for (const definitions of Object.values(plugin.hooks ?? {})) {
      expect(definitions).toHaveLength(1)
      expect(JSON.stringify(definitions)).toContain('orca-agent-hook')
    }
    expect(findManagedHook(plugin, 'PermissionRequest', 'claude-hook')?.async).toBe(true)
    expect(readFileSync(pluginHooks, 'utf8')).not.toContain('user-permission.sh')
  })

  it.each(['default', 'profile'])(
    'refresh leaves an unreadable %s config alone and upgrades the other one',
    async (unreadable) => {
      const configDir = join(home.dir, 'userData', 'claude-profiles', 'work', 'home')
      mkdirSync(configDir, { recursive: true })
      const paths = {
        default: claudeHookService.getStatus().configPath,
        profile: join(configDir, 'settings.json')
      }
      await claudeHookService.install(INSTALL_OPTIONS)
      await claudeHookService.install({ ...INSTALL_OPTIONS, configDir })
      const [damaged, intact] =
        unreadable === 'default' ? [paths.default, paths.profile] : [paths.profile, paths.default]
      const truncated = readFileSync(damaged, 'utf8').slice(0, -20)
      writeFileSync(damaged, truncated)
      bundled.path = sourceBinary()

      await claudeHookService.refreshManagedScripts()

      expect(readFileSync(damaged, 'utf8')).toBe(truncated)
      expect(
        invocationText(findManagedHook(readHooks(intact), 'PermissionRequest', 'claude-hook'))
      ).toMatch(nativeInvocation('claude'))
    }
  )

  it('upgrades legacy entries in Claude profile homes during refresh', async () => {
    const profileHome = join(home.dir, 'userData', 'claude-profiles', 'work', 'home')
    mkdirSync(profileHome, { recursive: true })
    const profileConfigPath = join(profileHome, 'settings.json')
    writeJson(profileConfigPath, userHookConfig())
    expect(
      (await claudeHookService.install({ ...INSTALL_OPTIONS, configDir: profileHome })).state
    ).toBe('installed')
    expect(readFileSync(profileConfigPath, 'utf8')).toContain(`claude-hook${scriptExtension}`)

    const source = sourceBinary()
    bundled.path = source
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)
    await claudeHookService.refreshManagedScripts()

    const profileConfig = readHooks(profileConfigPath)
    expect(
      invocationText(findManagedHook(profileConfig, 'PermissionRequest', 'claude-hook'))
    ).toMatch(nativeInvocation('claude'))
    expect(readFileSync(profileConfigPath, 'utf8')).toContain('/usr/local/bin/user-permission.sh')
  })
})
