import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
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
import { getSharedManagedScriptPath } from '../agent-hooks/installation/scripts/managed-hook-script-path'
import { anyHookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  installBundledNativeHookExecutable,
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import { applyCopilotManagedHooks, scanManagedCopilotHooks } from './copilot-managed-hook-config'
import {
  COPILOT_EVENTS,
  copilotDefinitionCommands,
  definitionsChanged,
  getCopilotNativeCommand,
  getManagedCommand
} from './copilot-managed-hook-definitions'
import {
  getManagedScript,
  getManagedScriptFileName,
  getManagedScriptPath
} from './copilot-managed-script'
import { installCopilotHooksRemote } from './copilot-remote-hook-install'

function getCopilotHome(): string {
  const fromEnv = process.env.COPILOT_HOME?.trim()
  return fromEnv ? fromEnv : join(homedir(), '.copilot')
}

function getConfigPath(): string {
  return join(getCopilotHome(), 'hooks', 'orca.json')
}

function getLegacyScriptPaths(): string[] {
  return ['copilot-hook.sh', 'copilot-hook.cmd', 'copilot-hook.ps1'].map(getSharedManagedScriptPath)
}

function getNativeExecutablePath(): string {
  return getInstalledNativeHookExecutablePath()
}

export class CopilotHookService {
  async refreshManagedScripts(): Promise<void> {
    const configPath = getConfigPath()
    const scriptPath = getManagedScriptPath()
    const isManagedCommand = createManagedCommandMatcher(getManagedScriptFileName())
    const readManaged = () => {
      const { config } = readHooksJsonWithRaw(configPath)
      const scan = config
        ? scanManagedCopilotHooks(config, isManagedCommand)
        : { any: false, legacy: false }
      return { config, scan }
    }
    const legacyScriptsPresent = await anyHookPathExists(getLegacyScriptPaths())
    const nativeExecutablePath = getNativeExecutablePath()
    const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
    if (!bundledAvailable) {
      await refreshManagedScriptIfPresent(scriptPath, getManagedScript())
      return
    }
    const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
      createMissing: legacyScriptsPresent || readManaged().scan.any
    })
    // Publishing awaits, so only a read made after it may be written back.
    const { config, scan } = readManaged()
    if (!available || !config) {
      if (legacyScriptsPresent) {
        await refreshManagedScriptIfPresent(scriptPath, getManagedScript())
      }
      return
    }
    if (!scan.any) {
      if (legacyScriptsPresent) {
        await refreshManagedScriptIfPresent(scriptPath, getManagedScript())
      }
      return
    }
    if (scan.legacy) {
      writeHooksJson(configPath, {
        ...config,
        hooks: upgradeManagedHookEvents(
          config.hooks ?? {},
          (eventName) => getCopilotNativeCommand(nativeExecutablePath, eventName),
          isManagedCommand
        )
      })
    }
  }

  getStatus(): AgentHookInstallStatus {
    const configPath = getConfigPath()
    const scriptPath = getManagedScriptPath()
    const nativeExecutablePath = getNativeExecutablePath()
    const config = readHooksJson(configPath)
    if (!config) {
      return {
        agent: 'copilot',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Copilot hooks/orca.json'
      }
    }

    const isManagedCommand = createManagedCommandMatcher(getManagedScriptFileName())
    const acceptedByEvent = new Map<string, string[]>(
      COPILOT_EVENTS.map((eventName) => [
        eventName,
        [
          getManagedCommand(scriptPath, eventName),
          getCopilotNativeCommand(nativeExecutablePath, eventName)
        ]
      ])
    )
    const missing: string[] = []
    let presentCount = 0
    let nativePresent = false
    for (const eventName of COPILOT_EVENTS) {
      const accepted = acceptedByEvent.get(eventName) ?? []
      const definitions = Array.isArray(config.hooks?.[eventName]) ? config.hooks![eventName]! : []
      const matched = definitions
        .flatMap(copilotDefinitionCommands)
        .filter(isManagedCommand)
        .filter((command) => accepted.includes(command))
      if (matched.length > 0) {
        presentCount += 1
        if (matched.some(isNativeHookCommand)) {
          nativePresent = true
        }
      } else {
        missing.push(eventName)
      }
    }
    let staleManagedPresent = false
    for (const [eventName, definitions] of Object.entries(config.hooks ?? {})) {
      if (!Array.isArray(definitions)) {
        continue
      }
      const accepted = acceptedByEvent.get(eventName) ?? []
      for (const command of definitions.flatMap(copilotDefinitionCommands)) {
        if (isManagedCommand(command) && !accepted.includes(command)) {
          staleManagedPresent = true
        }
      }
    }

    const managedHooksPresent = presentCount > 0 || staleManagedPresent
    let state: AgentHookInstallState
    let detail: string | null
    if (config.disableAllHooks === true && managedHooksPresent) {
      state = 'partial'
      detail = 'Managed Copilot hook file is disabled'
    } else if (staleManagedPresent) {
      state = 'partial'
      detail = 'Managed Copilot hook file contains stale entries'
    } else if (missing.length === 0) {
      state = 'installed'
      detail = null
    } else if (presentCount === 0 && !staleManagedPresent) {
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
    return { agent: 'copilot', state, configPath, managedHooksPresent, detail }
  }

  install(): AgentHookInstallStatus {
    const configPath = getConfigPath()
    const scriptPath = getManagedScriptPath()
    const config = readHooksJson(configPath)
    if (!config) {
      return {
        agent: 'copilot',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Copilot hooks/orca.json'
      }
    }

    const nativeExePath = installBundledNativeHookExecutable(getNativeExecutablePath())
    applyCopilotManagedHooks(config, (eventName) =>
      nativeExePath
        ? getCopilotNativeCommand(nativeExePath, eventName)
        : getManagedCommand(scriptPath, eventName)
    )
    if (!nativeExePath) {
      writeManagedScript(scriptPath, getManagedScript())
    }
    writeHooksJson(configPath, config)
    return this.getStatus()
  }

  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    return installCopilotHooksRemote(sftp, remoteHome)
  }

  remove(): AgentHookInstallStatus {
    const configPath = getConfigPath()
    if (!existsSync(configPath)) {
      return this.getStatus()
    }
    const config = readHooksJson(configPath)
    if (!config) {
      return {
        agent: 'copilot',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Copilot hooks/orca.json'
      }
    }

    const nextHooks = { ...config.hooks }
    const isManagedCommand = createManagedCommandMatcher(getManagedScriptFileName())
    let changed = false
    for (const [eventName, definitions] of Object.entries(nextHooks)) {
      if (!Array.isArray(definitions)) {
        continue
      }
      const cleaned = removeManagedCommands(definitions, isManagedCommand)
      changed = changed || definitionsChanged(definitions, cleaned)
      if (cleaned.length === 0) {
        delete nextHooks[eventName]
      } else {
        nextHooks[eventName] = cleaned
      }
    }
    if (!changed) {
      return this.getStatus()
    }
    config.hooks = nextHooks
    writeHooksJson(configPath, config)
    return this.getStatus()
  }
}

export const copilotHookService = new CopilotHookService()
