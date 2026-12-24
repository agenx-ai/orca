import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import type * as NodeOs from 'node:os'
import { parse as parseJsonc } from 'jsonc-parser'
import type * as ManagedHookScriptRefresh from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import type * as NativeHookExecutable from '../agent-hooks/installation/commands/native-hook-executable'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'

const home = vi.hoisted(() => ({ dir: '' }))
const bundled = vi.hoisted((): { path: string | null } => ({ path: null }))
const publishing = vi.hoisted((): { onPublished: (() => void) | null } => ({ onPublished: null }))

vi.mock('node:os', async (original) => {
  const os = await original<typeof NodeOs>()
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

import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { geminiHookService } from './hook-service'
import { cursorHookService } from '../cursor/hook-service'
import { droidHookService } from '../droid/hook-service'
import { commandCodeHookService } from '../command-code/hook-service'
import { copilotHookService } from '../copilot/hook-service'
import { grokHookService } from '../grok/hook-service'
import { devinHookService } from '../devin/hook-service'
import { kimiHookService } from '../kimi/hook-service'
import { museHookService } from '../muse/hook-service'
import { zcodeHookService } from '../zcode/hook-service'
import { dshHookService } from '../dsh/hook-service'
import { jcodeHookService } from '../jcode/hook-service'
import { kiroHookService } from '../kiro/hook-service'

type HookService = {
  getStatus: () => AgentHookInstallStatus | Promise<AgentHookInstallStatus>
  install: () => AgentHookInstallStatus | Promise<AgentHookInstallStatus>
  refreshManagedScripts: () => Promise<void>
  remove: () => AgentHookInstallStatus | Promise<AgentHookInstallStatus>
}

type AgentCase = {
  name: string
  service: HookService
  base: string
  setupUserConfig: () => void
  configPaths: () => string[]
  marker: string
  refreshMarkers?: string[]
  afterLegacyInstall?: () => void
}

const agentHooksDir = (): string => join(home.dir, '.orca', 'agent-hooks')
const nativeBinaryPath = (): string =>
  join(agentHooksDir(), process.platform === 'win32' ? 'orca-agent-hook.exe' : 'orca-agent-hook')
const legacyScriptPath = (base: string): string =>
  join(agentHooksDir(), `${base}-hook${process.platform === 'win32' ? '.cmd' : '.sh'}`)

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

function writeJson(path: string, value: unknown): void {
  writeFile(path, `${JSON.stringify(value, null, 2)}\n`)
}

function readText(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

function configTexts(agent: AgentCase): string[] {
  return agent.configPaths().map(readText)
}

/** Changes whenever a file is rewritten, even with the same bytes. */
function writeStamps(paths: string[]): (string | null)[] {
  return paths.map((path) => {
    const stat = existsSync(path) ? statSync(path) : null
    return stat && `${stat.ino}:${stat.mtimeMs}`
  })
}

function hasNativeCommand(text: string): boolean {
  return /orca-agent-hook(?!s)/.test(text)
}

function sourceBinary(): string {
  const source = join(home.dir, 'fixtures', 'orca-agent-hook-native')
  writeFile(source, 'native-hook-binary')
  return source
}

/** A fresh module graph is what the next app start sees. */
async function restartedService(name: string): Promise<HookService> {
  vi.resetModules()
  switch (name) {
    case 'gemini':
      return (await import('./hook-service')).geminiHookService
    case 'cursor':
      return (await import('../cursor/hook-service')).cursorHookService
    case 'droid':
      return (await import('../droid/hook-service')).droidHookService
    case 'command-code':
      return (await import('../command-code/hook-service')).commandCodeHookService
    case 'copilot':
      return (await import('../copilot/hook-service')).copilotHookService
    case 'grok':
      return (await import('../grok/hook-service')).grokHookService
    case 'devin':
      return (await import('../devin/hook-service')).devinHookService
    case 'kimi':
      return (await import('../kimi/hook-service')).kimiHookService
    case 'muse':
      return (await import('../muse/hook-service')).museHookService
    case 'zcode':
      return (await import('../zcode/hook-service')).zcodeHookService
    case 'dsh':
      return (await import('../dsh/hook-service')).dshHookService
    case 'jcode':
      return (await import('../jcode/hook-service')).jcodeHookService
    case 'kiro':
      return (await import('../kiro/hook-service')).kiroHookService
    default:
      throw new Error(`No hook service for ${name}`)
  }
}

type JsonRecord = Record<string, unknown>
type HookEvents = Record<string, JsonRecord[]>
type NestedHookEvents = { events: HookEvents }
type KiroListHook = { action?: { command?: string }; timeout?: number }

function hasNestedEvents(hooks: HookEvents | NestedHookEvents): hooks is NestedHookEvents {
  return hooks.events !== undefined
}

/** Every Orca command becomes one token, so equal results mean only commands changed. */
function maskOrcaCommands(value: unknown, isOrca: (command: string) => boolean): unknown {
  if (typeof value === 'string') {
    return isOrca(value) ? '<orca>' : value
  }
  if (Array.isArray(value)) {
    return value.map((entry) => maskOrcaCommands(entry, isOrca))
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).map(([key, entry]) => [key, maskOrcaCommands(entry, isOrca)])
  }
  return value
}

/** Drops one Orca event and gives the rest a user's own order, matcher, timeout and async. */
function customizeOrcaEntries(path: string, isOrca: (command: string) => boolean): void {
  const text = readText(path)
  if (path.endsWith('.toml')) {
    writeFile(path, text.replace(/^session_start = .*\n/m, ''))
    return
  }
  const config: { hooks: JsonRecord[] | HookEvents | NestedHookEvents } = parseJsonc(text)
  const hooks = config.hooks
  const runsOrca = (entry: unknown): boolean =>
    JSON.stringify(maskOrcaCommands(entry, isOrca)).includes('<orca>')
  const customize = (entry: JsonRecord): JsonRecord => {
    const nested: JsonRecord[] | null = Array.isArray(entry.hooks) ? entry.hooks : null
    return nested
      ? {
          ...entry,
          matcher: 'custom',
          hooks: nested.map((hook) => ({ ...hook, timeout: 7, async: true }))
        }
      : { ...entry, matcher: 'custom', timeout: 7, async: true }
  }
  if (Array.isArray(hooks)) {
    const orca = hooks.filter(runsOrca)
    config.hooks = [
      ...orca.slice(1).toReversed().map(customize),
      ...hooks.filter((entry) => !runsOrca(entry))
    ]
  } else {
    const events = hasNestedEvents(hooks) ? hooks.events : hooks
    const orcaOnly = Object.keys(events).find((name) => events[name].every(runsOrca))
    delete events[orcaOnly!]
    for (const [name, entries] of Object.entries(events)) {
      events[name] = [
        ...entries.filter(runsOrca).map(customize),
        ...entries.filter((entry) => !runsOrca(entry))
      ]
    }
  }
  writeJson(path, config)
}

function agents(): AgentCase[] {
  const geminiConfig = (): string => join(home.dir, '.gemini', 'settings.json')
  const cursorConfig = (): string => join(home.dir, '.cursor', 'hooks.json')
  const droidConfig = (): string => join(home.dir, '.factory', 'settings.json')
  const commandCodeConfig = (): string => join(home.dir, '.commandcode', 'settings.json')
  const copilotConfig = (): string => join(home.dir, '.copilot', 'hooks', 'orca.json')
  const grokConfig = (): string => join(home.dir, '.grok', 'hooks', 'orca-status.json')
  const devinConfig = (): string => join(home.dir, '.config', 'devin', 'config.json')
  const kimiConfig = (): string => join(home.dir, '.kimi-code', 'config.toml')
  const museConfig = (): string => join(home.dir, '.config', 'muse', 'settings.json')
  const museManaged = (): string => join(agentHooksDir(), 'muse-hooks.json')
  const zcodeConfig = (): string => join(home.dir, '.zcode', 'cli', 'config.json')
  const dshPatch = (): string => join(home.dir, '.dsh', 'cordis.patch.yml')
  const dshManaged = (): string => join(agentHooksDir(), 'dsh-hooks.json')
  const jcodeConfig = (): string => join(home.dir, '.jcode', 'config.toml')
  const kiroObject = (): string => join(home.dir, '.kiro', 'agents', 'object-agent.json')
  const kiroList = (): string => join(home.dir, '.kiro', 'agents', 'list-agent.json')
  const kiroStandalone = (): string => join(home.dir, '.kiro', 'hooks', 'orca-agent-status.json')

  return [
    {
      name: 'gemini',
      service: geminiHookService,
      base: 'gemini',
      marker: '/usr/local/bin/user-gemini.sh',
      setupUserConfig: () =>
        writeJson(geminiConfig(), {
          userSetting: 'user-gemini-kept',
          hooks: {
            BeforeAgent: [
              { hooks: [{ type: 'command', command: '/usr/local/bin/user-gemini.sh' }] }
            ]
          }
        }),
      configPaths: () => [geminiConfig()]
    },
    {
      name: 'cursor',
      service: cursorHookService,
      base: 'cursor',
      marker: '/usr/local/bin/user-cursor.sh',
      setupUserConfig: () =>
        writeJson(cursorConfig(), {
          version: 1,
          userSetting: 'user-cursor-kept',
          hooks: {
            beforeSubmitPrompt: [{ command: '/usr/local/bin/user-cursor.sh' }]
          }
        }),
      configPaths: () => [cursorConfig()]
    },
    {
      name: 'droid',
      service: droidHookService,
      base: 'droid',
      marker: '/usr/local/bin/user-droid.sh',
      setupUserConfig: () =>
        writeJson(droidConfig(), {
          model: 'x',
          userSetting: 'user-droid-kept',
          hooks: {
            Stop: [{ hooks: [{ type: 'command', command: '/usr/local/bin/user-droid.sh' }] }]
          }
        }),
      configPaths: () => [droidConfig(), join(home.dir, '.factory', 'hooks.json')]
    },
    {
      name: 'command-code',
      service: commandCodeHookService,
      base: 'command-code',
      marker: '/usr/local/bin/user-command-code.sh',
      setupUserConfig: () =>
        writeJson(commandCodeConfig(), {
          userSetting: 'user-command-code-kept',
          hooks: {
            Stop: [
              {
                hooks: [{ type: 'command', command: '/usr/local/bin/user-command-code.sh' }]
              }
            ]
          }
        }),
      configPaths: () => [commandCodeConfig()]
    },
    {
      name: 'copilot',
      service: copilotHookService,
      base: 'copilot',
      marker: '/usr/local/bin/user-copilot.sh',
      setupUserConfig: () =>
        writeJson(copilotConfig(), {
          userSetting: 'user-copilot-kept',
          hooks: {
            Stop: [{ type: 'command', bash: '/usr/local/bin/user-copilot.sh' }]
          }
        }),
      configPaths: () => [copilotConfig()]
    },
    {
      name: 'grok',
      service: grokHookService,
      base: 'grok',
      marker: '/usr/local/bin/user-grok.sh',
      setupUserConfig: () =>
        writeJson(grokConfig(), {
          userSetting: 'user-grok-kept',
          hooks: {
            Stop: [{ hooks: [{ type: 'command', command: '/usr/local/bin/user-grok.sh' }] }]
          }
        }),
      configPaths: () => [grokConfig()]
    },
    {
      name: 'devin',
      service: devinHookService,
      base: 'devin',
      marker: '/usr/local/bin/user-devin.sh',
      setupUserConfig: () =>
        writeFile(
          devinConfig(),
          `{
  // user-devin-kept
  "read_config_from": false,
  "userSetting": "user-devin-kept",
  "hooks": {
    "Stop": [
      { "hooks": [{ "type": "command", "command": "/usr/local/bin/user-devin.sh" }] }
    ]
  }
}
`
        ),
      configPaths: () => [devinConfig()]
    },
    {
      name: 'kimi',
      service: kimiHookService,
      base: 'kimi',
      marker: '/usr/local/bin/user-kimi.sh',
      setupUserConfig: () =>
        writeFile(
          kimiConfig(),
          `# user-kimi-kept
default_model = "k"

[[hooks]]
event = "Stop"
command = "/usr/local/bin/user-kimi.sh"
`
        ),
      configPaths: () => [kimiConfig()]
    },
    {
      name: 'muse',
      service: museHookService,
      base: 'muse',
      marker: '/usr/local/bin/user-muse.sh',
      setupUserConfig: () =>
        writeJson(museConfig(), {
          schema_version: 1,
          userSetting: 'user-muse-kept',
          hooks: {
            Stop: [{ hooks: [{ type: 'command', command: '/usr/local/bin/user-muse.sh' }] }]
          }
        }),
      configPaths: () => [museConfig(), museManaged()]
    },
    {
      name: 'zcode',
      service: zcodeHookService,
      base: 'zcode',
      marker: '/usr/local/bin/user-zcode.sh',
      setupUserConfig: () =>
        writeJson(zcodeConfig(), {
          userSetting: 'user-zcode-kept',
          hooks: {
            events: {
              Stop: [
                {
                  hooks: [{ type: 'command', command: '/usr/local/bin/user-zcode.sh' }]
                }
              ]
            }
          }
        }),
      configPaths: () => [zcodeConfig()]
    },
    {
      name: 'dsh',
      service: dshHookService,
      base: 'dsh',
      marker: 'user-kept',
      refreshMarkers: ['/usr/local/bin/user-dsh.sh'],
      setupUserConfig: () =>
        writeFile(
          dshPatch(),
          ['- id: user-kept', '  config:', "    apiKeyEnv: 'MY_KEY'", ''].join('\n')
        ),
      afterLegacyInstall: () => {
        const config: { hooks: Record<string, unknown[]> } = JSON.parse(readText(dshManaged()))
        config.hooks.SessionStart.push({
          hooks: [
            {
              type: 'command',
              command: '/usr/local/bin/user-dsh.sh',
              timeout: 10
            }
          ]
        })
        writeJson(dshManaged(), config)
      },
      configPaths: () => [dshPatch(), dshManaged()]
    },
    {
      name: 'jcode',
      service: jcodeHookService,
      base: 'jcode',
      marker: 'my-gate',
      setupUserConfig: () =>
        writeFile(
          jcodeConfig(),
          `[provider]
api_key = "sk-user"

[hooks]
turn_end = ["my-gate"]
`
        ),
      configPaths: () => [jcodeConfig()]
    },
    {
      name: 'kiro',
      service: kiroHookService,
      base: 'kiro',
      marker: '/usr/local/bin/user-kiro-object.sh',
      refreshMarkers: ['/usr/local/bin/user-kiro-list.sh'],
      setupUserConfig: () => {
        writeJson(kiroObject(), {
          name: 'object-agent',
          userSetting: 'user-kiro-kept',
          hooks: {
            Stop: [
              {
                command: '/usr/local/bin/user-kiro-object.sh',
                timeout_ms: 1000
              }
            ]
          }
        })
        writeJson(kiroList(), {
          name: 'list-agent',
          userSetting: 'user-kiro-kept',
          permissions: { tools: {} },
          hooks: [
            {
              name: 'user-hook',
              trigger: 'Stop',
              action: { type: 'command', command: '/usr/local/bin/user-kiro-list.sh' },
              timeout: 10
            }
          ]
        })
      },
      configPaths: () => [kiroObject(), kiroList(), kiroStandalone()]
    }
  ]
}

beforeEach(() => {
  home.dir = mkdtempSync(join(tmpdir(), 'orca-native-hook-migration-'))
  setAppEnvironment({
    getPath: () => join(home.dir, 'userData'),
    getAppPath: () => join(home.dir, 'app'),
    getVersion: () => '0.0.0',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  vi.stubEnv('HOME', home.dir)
  vi.stubEnv('USERPROFILE', home.dir)
  vi.stubEnv('ORCA_AGENT_HOOK_BIN', '')
  vi.stubEnv('FACTORY_HOME_OVERRIDE', '')
  vi.stubEnv('COPILOT_HOME', '')
  vi.stubEnv('KIMI_CODE_HOME', '')
  vi.stubEnv('XDG_CONFIG_HOME', '')
  vi.stubEnv('ZCODE_CLI_SETTINGS_FILE', '')
  vi.stubEnv('DSH_HOME', '')
  vi.stubEnv('JCODE_HOME', '')
  vi.stubEnv('KIRO_HOME', '')
  vi.stubEnv('GROK_HOME', '')
  vi.stubEnv('APPDATA', '')
  bundled.path = null
  publishing.onPublished = null
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home.dir, { recursive: true, force: true })
})

describe.skipIf(process.platform === 'win32')('standalone native hook migration', () => {
  it.each(agents())(
    '$name installs the shared native hook, preserves user hooks, and removes only its entries',
    async (agent) => {
      agent.setupUserConfig()
      bundled.path = sourceBinary()

      const installed = await agent.service.install()

      expect(installed.state).toBe('installed')
      expect(existsSync(nativeBinaryPath())).toBe(true)
      expect(readFileSync(nativeBinaryPath(), 'utf8')).toBe('native-hook-binary')
      const installedTexts = configTexts(agent).join('\n')
      expect(installedTexts).toContain(agent.marker)
      expect(hasNativeCommand(installedTexts)).toBe(true)
      expect(existsSync(legacyScriptPath(agent.base))).toBe(false)

      const removed = await agent.service.remove()

      expect(removed.state).toBe('not_installed')
      const removedTexts = configTexts(agent).join('\n')
      expect(removedTexts).toContain(agent.marker)
      expect(hasNativeCommand(removedTexts)).toBe(false)
      expect(existsSync(nativeBinaryPath())).toBe(true)
    }
  )

  it.each(agents())(
    '$name upgrades legacy hooks on refresh and keeps the legacy script over later starts',
    async (agent) => {
      agent.setupUserConfig()
      bundled.path = null

      const legacy = await agent.service.install()

      expect(legacy.state).toBe('installed')
      expect(existsSync(legacyScriptPath(agent.base))).toBe(true)
      expect(hasNativeCommand(configTexts(agent).join('\n'))).toBe(false)
      agent.afterLegacyInstall?.()
      const legacyScript = readText(legacyScriptPath(agent.base))

      bundled.path = sourceBinary()
      await agent.service.refreshManagedScripts()

      expect(existsSync(nativeBinaryPath())).toBe(true)
      const texts = configTexts(agent).join('\n')
      expect(texts).toContain(agent.marker)
      for (const marker of agent.refreshMarkers ?? []) {
        expect(texts).toContain(marker)
      }
      expect(hasNativeCommand(texts)).toBe(true)
      expect(texts).not.toContain(`${agent.base}-hook.sh`)
      expect((await agent.service.getStatus()).state).toBe('installed')

      // Sessions started before the rewrite still run the legacy command, across Orca restarts too.
      expect((await agent.service.install()).state).toBe('installed')
      const settledTexts = configTexts(agent)
      const settledPaths = [
        ...agent.configPaths(),
        nativeBinaryPath(),
        legacyScriptPath(agent.base)
      ]
      const settledStamps = writeStamps(settledPaths)
      for (let start = 0; start < 2; start++) {
        const service = await restartedService(agent.name)
        await service.refreshManagedScripts()
        expect((await service.install()).state).toBe('installed')
      }
      expect(readText(legacyScriptPath(agent.base))).toBe(legacyScript)
      expect(configTexts(agent)).toEqual(settledTexts)
      expect(writeStamps(settledPaths)).toEqual(settledStamps)
    }
  )

  it.each(agents())(
    '$name keeps the legacy script when install itself converts the config',
    async (agent) => {
      agent.setupUserConfig()
      await agent.service.install()
      const legacyScript = readText(legacyScriptPath(agent.base))
      bundled.path = sourceBinary()

      expect((await agent.service.install()).state).toBe('installed')
      expect(hasNativeCommand(configTexts(agent).join('\n'))).toBe(true)
      await (await restartedService(agent.name)).install()
      expect(legacyScript).not.toBe('')
      expect(readText(legacyScriptPath(agent.base))).toBe(legacyScript)
    }
  )

  it.each(agents())(
    '$name refresh adds no entries because of a leftover legacy script',
    async (agent) => {
      agent.setupUserConfig()
      writeFile(legacyScriptPath(agent.base), 'legacy')
      const before = configTexts(agent)
      bundled.path = sourceBinary()

      await agent.service.refreshManagedScripts()
      await (await restartedService(agent.name)).refreshManagedScripts()

      expect(configTexts(agent)).toEqual(before)
    }
  )

  it.each(agents())(
    '$name refresh does not create a config folder because of a leftover legacy script',
    async (agent) => {
      writeFile(legacyScriptPath(agent.base), 'legacy')
      bundled.path = sourceBinary()
      const outsideOrca = () =>
        readdirSync(home.dir, { recursive: true, encoding: 'utf8' })
          .filter((path) => !path.startsWith('.orca'))
          .sort()
      const before = outsideOrca()

      await agent.service.refreshManagedScripts()

      expect(outsideOrca()).toEqual(before)
    }
  )

  it.each(agents().flatMap((agent) => [false, true].map((leftover) => ({ ...agent, leftover }))))(
    '$name refresh keeps native entries when the binary cannot be replaced (leftover script: $leftover)',
    async (agent) => {
      agent.setupUserConfig()
      bundled.path = sourceBinary()
      await agent.service.install()
      if (agent.leftover) {
        writeFile(legacyScriptPath(agent.base), 'legacy')
      }
      writeFile(nativeBinaryPath(), 'older-binary')
      const before = configTexts(agent)
      expect(hasNativeCommand(before.join('\n'))).toBe(true)
      bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')

      await agent.service.refreshManagedScripts()

      expect(configTexts(agent)).toEqual(before)
    }
  )

  it('Muse refresh keeps native entries on Windows when the binary cannot be replaced', async () => {
    const muse = agents().find((agent) => agent.name === 'muse')!
    const original = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { ...original, value: 'win32' })
    try {
      bundled.path = sourceBinary()
      await muse.service.install()
      const managedHooks = join(agentHooksDir(), 'muse-hooks.json')
      const before = readText(managedHooks)
      expect(before).not.toBe('')
      writeFile(legacyScriptPath('muse'), 'legacy')
      writeFile(nativeBinaryPath(), 'older-binary')
      bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')

      await muse.service.refreshManagedScripts()

      expect(readText(managedHooks)).toBe(before)
    } finally {
      Object.defineProperty(process, 'platform', original)
    }
  })

  it.each(agents())(
    '$name stays on legacy hooks when the bundled binary cannot replace an older one',
    async (agent) => {
      agent.setupUserConfig()
      await agent.service.install()
      writeFile(nativeBinaryPath(), 'older-binary')
      const before = configTexts(agent)
      bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')

      await agent.service.refreshManagedScripts()
      expect(configTexts(agent)).toEqual(before)
      expect(existsSync(legacyScriptPath(agent.base))).toBe(true)

      expect((await agent.service.install()).state).toBe('installed')
      expect(hasNativeCommand(configTexts(agent).join('\n'))).toBe(false)
      expect(existsSync(legacyScriptPath(agent.base))).toBe(true)
    }
  )

  it.each(agents())(
    '$name keeps a config edit made while refresh publishes the binary',
    async (agent) => {
      agent.setupUserConfig()
      await agent.service.install()
      agent.afterLegacyInstall?.()
      bundled.path = sourceBinary()
      const edit = (text: string): string =>
        text
          .replaceAll('/usr/local/bin/user-', '/usr/local/bin/edited-')
          .replaceAll('my-gate', 'edited-gate')
      const editedCount = (text: string): number => text.split(/edited-/).length
      let expected: number[] = []
      publishing.onPublished = () => {
        publishing.onPublished = null
        for (const path of agent.configPaths().filter(existsSync)) {
          writeFile(path, edit(readText(path)))
        }
        expected = configTexts(agent).map(editedCount)
      }

      await agent.service.refreshManagedScripts()

      expect(expected.some((count) => count > 1)).toBe(true)
      expect(configTexts(agent).map(editedCount)).toEqual(expected)
      // Grok leaves a config that changed under it for the next refresh.
      expect(hasNativeCommand(configTexts(agent).join('\n'))).toBe(agent.name !== 'grok')
    }
  )

  it.each(agents().filter(({ name }) => !['cursor', 'kimi', 'muse'].includes(name)))(
    '$name refresh changes nothing but the Orca commands already in the config',
    async (agent) => {
      agent.setupUserConfig()
      await agent.service.install()
      agent.afterLegacyInstall?.()
      const isOrca = createManagedCommandMatcher(`${agent.base}-hook.sh`)
      const paths = agent.configPaths().filter((path) => existsSync(path) && !path.endsWith('.yml'))
      for (const path of paths) {
        customizeOrcaEntries(path, isOrca)
      }
      const masked = (): unknown[] =>
        paths.map((path) =>
          path.endsWith('.toml')
            ? readText(path).replace(/"(?:[^"\\]|\\.)*"/g, (literal) =>
                isOrca(JSON.parse(literal)) ? '<orca>' : literal
              )
            : maskOrcaCommands(parseJsonc(readText(path)), isOrca)
        )
      const before = masked()
      expect(JSON.stringify(before)).toContain('<orca>')
      bundled.path = sourceBinary()

      await agent.service.refreshManagedScripts()

      expect(masked()).toEqual(before)
      const texts = paths.map(readText).join('\n')
      expect(texts).not.toContain(`${agent.base}-hook.sh`)
      expect(hasNativeCommand(texts)).toBe(true)
    }
  )

  it.each(agents())(
    '$name reports partial when native entries remain but the shared binary is missing',
    async (agent) => {
      agent.setupUserConfig()
      bundled.path = sourceBinary()
      expect((await agent.service.install()).state).toBe('installed')

      rmSync(nativeBinaryPath(), { force: true })
      bundled.path = null
      const status = await agent.service.getStatus()

      expect(status.state).toBe('partial')
      expect(status.detail).toContain('Managed native hook executable is missing')
    }
  )

  it('applies native commands to both Kiro V2 config shapes and the V3 standalone file', async () => {
    const kiro = agents().find((agent) => agent.name === 'kiro')!
    kiro.setupUserConfig()
    bundled.path = sourceBinary()

    expect(await kiro.service.install()).toMatchObject({ state: 'installed' })

    const { hooks: objectHooks }: { hooks: HookEvents } = JSON.parse(
      readText(join(home.dir, '.kiro', 'agents', 'object-agent.json'))
    )
    expect(
      objectHooks.Stop.some(
        (definition) =>
          definition.command === '/usr/local/bin/user-kiro-object.sh' &&
          definition.timeout_ms === 1000
      )
    ).toBe(true)
    const managedObject = Object.values(objectHooks)
      .flat()
      .find(
        (definition) =>
          typeof definition.command === 'string' &&
          definition.command.includes('orca-agent-hook" kiro')
      )
    expect(managedObject?.timeout_ms).toBe(10000)

    const { hooks: listHooks }: { hooks: KiroListHook[] } = JSON.parse(
      readText(join(home.dir, '.kiro', 'agents', 'list-agent.json'))
    )
    expect(
      listHooks.some((entry) => entry.action?.command === '/usr/local/bin/user-kiro-list.sh')
    ).toBe(true)
    const managedList = listHooks.find((entry) =>
      entry.action?.command?.includes('orca-agent-hook" kiro')
    )
    expect(managedList?.timeout).toBe(10)

    const { hooks: standaloneHooks }: { hooks: KiroListHook[] } = JSON.parse(
      readText(join(home.dir, '.kiro', 'hooks', 'orca-agent-status.json'))
    )
    expect(standaloneHooks.length).toBe(6)
    for (const entry of standaloneHooks) {
      expect(entry.action?.command).toMatch(
        /^\[ -n "\$\{ORCA_PANE_KEY-.* \] \|\| exit 0; \[ -x .*orca-agent-hook" kiro/
      )
      expect(entry.timeout).toBe(10)
    }
  })
})
