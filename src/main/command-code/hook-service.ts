import { existsSync } from 'node:fs'
import type { SFTPWrapper } from 'ssh2'
import type {
  AgentHookInstallState,
  AgentHookInstallStatus
} from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import {
  createManagedCommandMatcher,
  removeManagedCommands
} from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { upgradeManagedHookEvents } from '../agent-hooks/installation/commands/managed-hook-command-upgrade'
import {
  readHooksJson,
  readHooksJsonWithRaw
} from '../agent-hooks/installation/configuration/hooks-json-read'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import { refreshManagedScriptIfPresent } from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import { anyHookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  installBundledNativeHookExecutable,
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import {
  readHooksJsonRemote,
  writeHooksJsonRemote
} from '../agent-hooks/installation/configuration/hooks-json-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import { buildCommandCodeManagedScript } from './command-code-managed-script'
import {
  buildInstalledConfig,
  COMMAND_CODE_EVENTS,
  commandCodeDefinitionCommands,
  getConfigPath,
  getLegacyScriptPaths,
  getManagedCommand,
  getManagedScriptFileName,
  getManagedScriptPath,
  getNativeCommand,
  getNativeExecutablePath,
  getPosixManagedCommand,
  scanManagedCommandCodeHooks
} from './hook-settings'

export class CommandCodeHookService {
  async refreshManagedScripts(): Promise<void> {
    const configPath = getConfigPath()
    const scriptPath = getManagedScriptPath()
    const isManagedCommand = createManagedCommandMatcher(getManagedScriptFileName())
    const readManaged = () => {
      const { config } = readHooksJsonWithRaw(configPath)
      const scan = config
        ? scanManagedCommandCodeHooks(config, isManagedCommand)
        : { any: false, legacy: false }
      return { config, scan }
    }
    const legacyScriptsPresent = await anyHookPathExists(getLegacyScriptPaths())
    const nativeExecutablePath = getNativeExecutablePath()
    const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
    if (!bundledAvailable) {
      await refreshManagedScriptIfPresent(scriptPath, buildCommandCodeManagedScript())
      return
    }
    const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
      createMissing: legacyScriptsPresent || readManaged().scan.any
    })
    // Publishing awaits, so only a read made after it may be written back.
    const { config, scan } = readManaged()
    if (!available || !config) {
      if (legacyScriptsPresent) {
        await refreshManagedScriptIfPresent(scriptPath, buildCommandCodeManagedScript())
      }
      return
    }
    if (!scan.any) {
      if (legacyScriptsPresent) {
        await refreshManagedScriptIfPresent(scriptPath, buildCommandCodeManagedScript())
      }
      return
    }
    if (scan.legacy) {
      writeHooksJson(configPath, {
        ...config,
        hooks: upgradeManagedHookEvents(
          config.hooks ?? {},
          () => getNativeCommand(nativeExecutablePath),
          isManagedCommand
        )
      })
    }
  }

  getStatus(): AgentHookInstallStatus {
    const configPath = getConfigPath()
    const nativeExecutablePath = getNativeExecutablePath()
    const config = readHooksJson(configPath)
    if (!config) {
      return {
        agent: 'command-code',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Command Code settings.json'
      }
    }

    const isManagedCommand = createManagedCommandMatcher(getManagedScriptFileName())
    const missing: string[] = []
    let presentCount = 0
    let nativePresent = false
    for (const event of COMMAND_CODE_EVENTS) {
      const definitions = Array.isArray(config.hooks?.[event.eventName])
        ? config.hooks![event.eventName]!
        : []
      const matched = definitions.flatMap(commandCodeDefinitionCommands).filter(isManagedCommand)
      if (matched.length > 0) {
        presentCount += 1
        if (matched.some(isNativeHookCommand)) {
          nativePresent = true
        }
      } else {
        missing.push(event.eventName)
      }
    }

    const managedHooksPresent = presentCount > 0
    let state: AgentHookInstallState
    let detail: string | null
    if (missing.length === 0) {
      state = 'installed'
      detail = null
    } else if (presentCount === 0) {
      state = 'not_installed'
      detail = null
    } else {
      state = 'partial'
      detail = `Managed hook missing for events: ${missing.join(', ')}`
    }
    if (state === 'installed' && nativePresent && !existsSync(nativeExecutablePath)) {
      state = 'partial'
      detail = 'Managed native hook executable is missing'
    }
    return { agent: 'command-code', state, configPath, managedHooksPresent, detail }
  }

  install(): AgentHookInstallStatus {
    const configPath = getConfigPath()
    const scriptPath = getManagedScriptPath()
    const config = readHooksJson(configPath)
    if (!config) {
      return {
        agent: 'command-code',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Command Code settings.json'
      }
    }

    const nativeExePath = installBundledNativeHookExecutable(getNativeExecutablePath())
    const command = nativeExePath ? getNativeCommand(nativeExePath) : getManagedCommand(scriptPath)
    buildInstalledConfig(config, command, getManagedScriptFileName())
    if (!nativeExePath) {
      writeManagedScript(scriptPath, buildCommandCodeManagedScript())
    }
    writeHooksJson(configPath, config)
    return this.getStatus()
  }

  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    const home = remoteHome.replace(/\/$/, '')
    const remoteConfigPath = `${home}/.commandcode/settings.json`
    const remoteScriptPath = `${home}/.orca/agent-hooks/command-code-hook.sh`
    try {
      const config = await readHooksJsonRemote(sftp, remoteConfigPath)
      if (!config) {
        return {
          agent: 'command-code',
          state: 'error',
          configPath: remoteConfigPath,
          managedHooksPresent: false,
          detail: 'Could not parse remote Command Code settings.json'
        }
      }

      buildInstalledConfig(config, getPosixManagedCommand(remoteScriptPath), 'command-code-hook.sh')
      await writeManagedScriptRemote(sftp, remoteScriptPath, buildCommandCodeManagedScript('posix'))
      await writeHooksJsonRemote(sftp, remoteConfigPath, config)

      return {
        agent: 'command-code',
        state: 'installed',
        configPath: remoteConfigPath,
        managedHooksPresent: true,
        detail: null
      }
    } catch (err) {
      return {
        agent: 'command-code',
        state: 'error',
        configPath: remoteConfigPath,
        managedHooksPresent: false,
        detail: err instanceof Error ? err.message : String(err)
      }
    }
  }

  remove(): AgentHookInstallStatus {
    const configPath = getConfigPath()
    const config = readHooksJson(configPath)
    if (!config) {
      return {
        agent: 'command-code',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Command Code settings.json'
      }
    }

    const nextHooks = { ...config.hooks }
    const isManagedCommand = createManagedCommandMatcher(getManagedScriptFileName())
    for (const [eventName, definitions] of Object.entries(nextHooks)) {
      if (!Array.isArray(definitions)) {
        continue
      }
      const cleaned = removeManagedCommands(definitions, isManagedCommand)
      if (cleaned.length === 0) {
        delete nextHooks[eventName]
      } else {
        nextHooks[eventName] = cleaned
      }
    }

    config.hooks = nextHooks
    writeHooksJson(configPath, config)
    return this.getStatus()
  }
}

export const commandCodeHookService = new CommandCodeHookService()
