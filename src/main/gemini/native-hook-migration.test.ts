import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import type * as NodeOs from 'node:os'
import { parse as parseJsonc } from 'jsonc-parser'
import type * as ManagedHookScriptRefresh from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import type * as NativeHookExecutable from '../agent-hooks/installation/commands/native-hook-executable'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'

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

import { MANAGED_HOOK_TIMEOUT_SECONDS } from '../agent-hooks/installation/configuration/hook-config-schema'
import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { KIMI_HOOK_EVENTS, KIMI_MANAGED_HOOK_MARKERS } from '../kimi/kimi-hook-config-toml'
import { agents, configTexts, hasNativeCommand } from './native-hook-migration-agents.test-support'
import {
  type AgentCase,
  agentHooksDir,
  type HookService,
  legacyScriptPath,
  nativeBinaryPath,
  readText,
  writeFile,
  writeJson
} from './native-hook-migration-files.test-support'

/** Changes whenever a file is rewritten, even with the same bytes. */
function writeStamps(paths: string[]): (string | null)[] {
  return paths.map((path) => {
    const stat = existsSync(path) ? statSync(path) : null
    return stat && `${stat.ino}:${stat.mtimeMs}`
  })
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

/** Config text with the PowerShell of every -EncodedCommand appended. */
function decodedConfigText(agent: AgentCase): string {
  const text = configTexts(agent).join('\n')
  const scripts = [...text.matchAll(/-EncodedCommand ([A-Za-z0-9+/=]+)/g)].map((match) =>
    Buffer.from(match[1], 'base64').toString('utf16le')
  )
  return [text, ...scripts].join('\n')
}

describe.runIf(process.platform === 'win32')('standalone native hook migration on Windows', () => {
  it.each(agents())(
    '$name moves its .cmd hooks to the exe on refresh and removes only its entries',
    async (agent) => {
      agent.setupUserConfig()
      expect((await agent.service.install()).state).toBe('installed')
      expect(existsSync(legacyScriptPath(agent.base))).toBe(true)
      expect(hasNativeCommand(decodedConfigText(agent))).toBe(false)
      agent.afterLegacyInstall?.()

      bundled.path = sourceBinary()
      await agent.service.refreshManagedScripts()

      expect(readFileSync(nativeBinaryPath(), 'utf8')).toBe('native-hook-binary')
      const refreshed = decodedConfigText(agent)
      expect(refreshed).toContain('orca-agent-hook.exe')
      expect(refreshed).not.toContain(`${agent.base}-hook.cmd`)
      for (const marker of [agent.marker, ...(agent.refreshMarkers ?? [])]) {
        expect(refreshed).toContain(marker)
      }
      expect((await agent.service.getStatus()).state).toBe('installed')
      expect(existsSync(legacyScriptPath(agent.base))).toBe(true)

      expect((await agent.service.remove()).state).toBe('not_installed')
      const removed = decodedConfigText(agent)
      expect(removed).toContain(agent.marker)
      expect(hasNativeCommand(removed)).toBe(false)
      expect(existsSync(nativeBinaryPath())).toBe(true)
    }
  )

  it.each(agents())(
    '$name keeps its .cmd or exe entries on Windows while the exe cannot be replaced',
    async (agent) => {
      agent.setupUserConfig()
      await agent.service.install()
      writeFile(nativeBinaryPath(), 'older-binary')
      bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')
      const legacy = configTexts(agent)
      await agent.service.refreshManagedScripts()
      expect(configTexts(agent)).toEqual(legacy)
      expect((await agent.service.install()).state).toBe('installed')
      expect(hasNativeCommand(decodedConfigText(agent))).toBe(false)
      expect(existsSync(legacyScriptPath(agent.base))).toBe(true)

      bundled.path = sourceBinary()
      await agent.service.install()
      expect(hasNativeCommand(decodedConfigText(agent))).toBe(true)
      writeFile(nativeBinaryPath(), 'older-binary')
      bundled.path = join(home.dir, 'fixtures', 'unreadable-binary')
      const native = configTexts(agent)
      await agent.service.refreshManagedScripts()
      expect(configTexts(agent)).toEqual(native)
    }
  )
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

  it('Cursor refresh rebuilds its entries last with the default timeout and keeps async', async () => {
    const cursor = agents().find((agent) => agent.name === 'cursor')!
    const [configPath] = cursor.configPaths()
    cursor.setupUserConfig()
    await cursor.service.install()
    const config: { hooks: HookEvents } = JSON.parse(readText(configPath))
    const [user, orca] = config.hooks.beforeSubmitPrompt
    const events = Object.keys(config.hooks)
    config.hooks.beforeSubmitPrompt = [
      { ...orca, timeout: 7, async: true },
      user,
      { ...orca, timeout: 7 }
    ]
    config.hooks.sessionStart = [orca, user]
    writeJson(configPath, config)
    bundled.path = sourceBinary()

    await cursor.service.refreshManagedScripts()

    const { hooks }: { hooks: HookEvents } = JSON.parse(readText(configPath))
    expect(Object.keys(hooks).sort()).toEqual([...events, 'sessionStart'].sort())
    expect(hooks.beforeSubmitPrompt).toEqual([
      user,
      {
        command: expect.stringContaining('orca-agent-hook'),
        timeout: MANAGED_HOOK_TIMEOUT_SECONDS,
        async: true
      }
    ])
    expect(hooks.sessionStart).toEqual([user])
  })

  it('Kimi refresh rebuilds the whole managed block and leaves the rest of the file alone', async () => {
    const kimi = agents().find((agent) => agent.name === 'kimi')!
    const [configPath] = kimi.configPaths()
    kimi.setupUserConfig()
    const userText = readText(configPath)
    await kimi.service.install()
    const tables = readText(configPath).split('[[hooks]]')
    // Drops the first Orca event and edits the timeouts of the others.
    tables.splice(2, 1)
    writeFile(configPath, tables.join('[[hooks]]').replaceAll(/^timeout = \d+$/gm, 'timeout = 7'))
    bundled.path = sourceBinary()

    await kimi.service.refreshManagedScripts()

    const text = readText(configPath)
    expect(text).toContain(userText.trimEnd())
    const block = text.slice(text.indexOf(KIMI_MANAGED_HOOK_MARKERS.startMarker))
    expect([...block.matchAll(/^event = "(.*)"$/gm)].map(([, event]) => event)).toEqual([
      ...KIMI_HOOK_EVENTS
    ])
    expect(block.match(/^command = .*orca-agent-hook.*$/gm)).toHaveLength(KIMI_HOOK_EVENTS.length)
    expect([...new Set(block.match(/^timeout = .*$/gm))]).toEqual([
      `timeout = ${MANAGED_HOOK_TIMEOUT_SECONDS}`
    ])
  })

  it('Muse refresh rewrites its own hooks file and leaves the user settings alone', async () => {
    const muse = agents().find((agent) => agent.name === 'muse')!
    const [settingsPath, managedPath] = muse.configPaths()
    muse.setupUserConfig()
    await muse.service.install()
    const settings = readText(settingsPath)
    const { hooks: legacy }: { hooks: HookEvents } = JSON.parse(readText(managedPath))
    const edited = Object.fromEntries(
      Object.entries(legacy)
        .slice(1)
        .toReversed()
        .map(([event, definitions]) => [
          event,
          JSON.parse(JSON.stringify(definitions).replaceAll(/"timeout":\d+/g, '"timeout":7'))
        ])
    )
    writeJson(managedPath, { hooks: edited })
    bundled.path = sourceBinary()

    await muse.service.refreshManagedScripts()

    const { hooks }: { hooks: HookEvents } = JSON.parse(readText(managedPath))
    const withoutCommands = (events: HookEvents) =>
      JSON.stringify(events).replaceAll(/"command":"(?:[^"\\]|\\.)*"/g, '"command":""')
    expect(withoutCommands(hooks)).toBe(withoutCommands(legacy))
    expect(Object.values(hooks).every((entry) => hasNativeCommand(JSON.stringify(entry)))).toBe(
      true
    )
    expect(readText(settingsPath)).toBe(settings)
  })

  it.each(agents())('$name refresh leaves a config it cannot parse alone', async (agent) => {
    agent.setupUserConfig()
    await agent.service.install()
    const paths = agent.configPaths().filter(existsSync)
    for (const path of paths) {
      writeFile(path, `${readText(path).trimEnd().slice(0, -1)}\n[[[ "`)
    }
    const damaged = paths.map(readText)
    bundled.path = sourceBinary()

    await agent.service.refreshManagedScripts()

    expect(paths.map(readText)).toEqual(damaged)
  })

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
