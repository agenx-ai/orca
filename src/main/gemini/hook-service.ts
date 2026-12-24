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
import { anyHookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  installBundledNativeHookExecutable,
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import {
  readHooksJsonRemoteWithRaw,
  writeHooksJsonRemote
} from '../agent-hooks/installation/configuration/hooks-json-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import {
  GEMINI_EVENTS,
  geminiEventCommands,
  scanManagedGeminiHooks,
  withManagedGeminiHooks
} from './gemini-hook-config'
import {
  getLegacyScriptPaths,
  getManagedCommand,
  getManagedScript,
  getManagedScriptFileName,
  getManagedScriptPath,
  getNativeCommand,
  getNativeExecutablePath,
  getPosixManagedCommand
} from './hook-script'

export { getManagedScript }

function getConfigPath(): string {
  return join(homedir(), '.gemini', 'settings.json')
}

function remoteError(configPath: string, detail: string): AgentHookInstallStatus {
  return { agent: 'gemini', state: 'error', configPath, managedHooksPresent: false, detail }
}

export class GeminiHookService {
  async refreshManagedScripts(): Promise<void> {
    const configPath = getConfigPath()
    const scriptPath = getManagedScriptPath()
    const isManagedCommand = createManagedCommandMatcher(getManagedScriptFileName())
    const readManaged = () => {
      const { config } = readHooksJsonWithRaw(configPath)
      const scan = config
        ? scanManagedGeminiHooks(config, isManagedCommand)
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
          () => getNativeCommand(nativeExecutablePath),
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
        agent: 'gemini',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Gemini settings.json'
      }
    }

    const isManagedCommand = createManagedCommandMatcher(getManagedScriptFileName())
    const missing: string[] = []
    let presentCount = 0
    let nativePresent = false
    let legacyPresent = false
    for (const eventName of GEMINI_EVENTS) {
      const definitions = Array.isArray(config.hooks?.[eventName]) ? config.hooks![eventName]! : []
      const matched = geminiEventCommands(definitions).filter(isManagedCommand)
      if (matched.some(isNativeHookCommand)) {
        nativePresent = true
      }
      if (matched.some((command) => !isNativeHookCommand(command))) {
        legacyPresent = true
      }
      if (matched.length > 0) {
        presentCount += 1
      } else {
        missing.push(eventName)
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
    } else if (state === 'installed' && legacyPresent && !existsSync(scriptPath)) {
      state = 'partial'
      detail = 'Managed hook script is missing'
    }
    return { agent: 'gemini', state, configPath, managedHooksPresent, detail }
  }

  install(): AgentHookInstallStatus {
    const configPath = getConfigPath()
    const scriptPath = getManagedScriptPath()
    const config = readHooksJson(configPath)
    if (!config) {
      return {
        agent: 'gemini',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Gemini settings.json'
      }
    }

    const nativeExePath = installBundledNativeHookExecutable(getNativeExecutablePath())
    const command = nativeExePath ? getNativeCommand(nativeExePath) : getManagedCommand(scriptPath)
    config.hooks = withManagedGeminiHooks(config, command, getManagedScriptFileName())
    if (!nativeExePath) {
      writeManagedScript(scriptPath, getManagedScript())
    }
    writeHooksJson(configPath, config)
    return this.getStatus()
  }

  // Remote hooks use POSIX paths and the same event/config contract as local installation.
  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    const remoteConfigPath = `${remoteHome.replace(/\/$/, '')}/.gemini/settings.json`
    const remoteScriptPath = `${remoteHome.replace(/\/$/, '')}/.orca/agent-hooks/gemini-hook.sh`
    try {
      const command = getPosixManagedCommand(remoteScriptPath)
      // Publish scripts before config so interrupted installs cannot reference missing files.
      // Remote hook syntax is POSIX regardless of the client platform.
      await writeManagedScriptRemote(sftp, remoteScriptPath, getManagedScript('posix'))
      for (let attempt = 0; ; attempt++) {
        const snapshot = await readHooksJsonRemoteWithRaw(sftp, remoteConfigPath)
        if (!snapshot.config) {
          return remoteError(remoteConfigPath, 'Could not parse remote Gemini settings.json')
        }
        // A save after the read is kept; re-read and redo the merge on the user's revision.
        const next = {
          ...snapshot.config,
          hooks: withManagedGeminiHooks(snapshot.config, command, 'gemini-hook.sh')
        }
        if (
          await writeHooksJsonRemote(sftp, remoteConfigPath, next, { computedFrom: snapshot.raw })
        ) {
          return {
            agent: 'gemini',
            state: 'installed',
            configPath: remoteConfigPath,
            managedHooksPresent: true,
            detail: null
          }
        }
        if (attempt === 2) {
          return remoteError(
            remoteConfigPath,
            `${remoteConfigPath} kept changing while Orca updated it`
          )
        }
      }
    } catch (err) {
      return {
        agent: 'gemini',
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
        agent: 'gemini',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Gemini settings.json'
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

export const geminiHookService = new GeminiHookService()
