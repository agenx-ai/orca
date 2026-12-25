import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  AgentHookInstallState,
  AgentHookInstallStatus
} from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { resolveGrokHomeDir } from '../../shared/agent-hook-listener/providers/grok/grok-session-paths'
import {
  hooksJsonErrorStatus,
  isPlainObject,
  readHooksJsonWithRaw
} from '../agent-hooks/installation/configuration/hooks-json-read'
import type { HooksConfig } from '../agent-hooks/installation/configuration/hook-config-schema'
import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { getSharedManagedScriptPath } from '../agent-hooks/installation/scripts/managed-hook-script-path'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import { GROK_EVENTS } from './grok-hook-config'
import {
  getGrokManagedCommand,
  getGrokManagedScriptFileName,
  getGrokManagedScriptPath,
  getGrokNativeCommand
} from './grok-hook-script'

export const GROK_PARSE_ERROR_DETAIL = 'Could not parse Grok hook config'

export function getGrokConfigPath(): string {
  // Use Grok's selected home and a dedicated managed file so unrelated user hook files stay untouched.
  return join(resolveGrokHomeDir(), 'hooks', 'orca-status.json')
}

export function getGrokLegacyScriptPaths(): string[] {
  return ['grok-hook.sh', 'grok-hook.cmd', 'grok-hook.ps1'].map(getSharedManagedScriptPath)
}

export function getGrokNativeExecutablePath(): string {
  return getInstalledNativeHookExecutablePath()
}

export function grokDefinitionCommands(definition: unknown): string[] {
  if (!isPlainObject(definition)) {
    return []
  }
  return [
    definition.command,
    definition.bash,
    definition.powershell,
    ...(Array.isArray(definition.hooks)
      ? definition.hooks.map((hook) => (isPlainObject(hook) ? hook.command : undefined))
      : [])
  ].filter((command): command is string => typeof command === 'string')
}

export function scanManagedGrokHooks(
  config: HooksConfig,
  isManagedCommand: (command: string | undefined) => boolean
): { any: boolean; legacy: boolean } {
  const scan = { any: false, legacy: false }
  for (const definitions of Object.values(config.hooks ?? {})) {
    if (!Array.isArray(definitions)) {
      continue
    }
    for (const command of definitions.flatMap(grokDefinitionCommands)) {
      if (!isManagedCommand(command)) {
        continue
      }
      scan.any = true
      if (!isNativeHookCommand(command)) {
        scan.legacy = true
      }
    }
  }
  return scan
}

export function isSymbolicLinkSync(configPath: string): boolean {
  try {
    return lstatSync(configPath).isSymbolicLink()
  } catch {
    return false
  }
}

export function readGrokHookConfigRawSync(configPath: string): string | null {
  try {
    return readFileSync(configPath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null
    }
    throw error
  }
}

export function notInstalledStatus(
  configPath: string,
  detail: string | null = null
): AgentHookInstallStatus {
  return {
    agent: 'grok',
    state: detail ? 'error' : 'not_installed',
    configPath,
    managedHooksPresent: false,
    detail
  }
}

export function getGrokHookStatus(): AgentHookInstallStatus {
  const configPath = getGrokConfigPath()
  const scriptPath = getGrokManagedScriptPath()
  const nativeExecutablePath = getGrokNativeExecutablePath()
  const { config, unparsable } = readHooksJsonWithRaw(configPath)
  if (!config) {
    return hooksJsonErrorStatus('grok', configPath, GROK_PARSE_ERROR_DETAIL, unparsable)
  }

  const isManagedCommand = createManagedCommandMatcher(getGrokManagedScriptFileName())
  const acceptedCommands = [
    getGrokManagedCommand(scriptPath),
    getGrokNativeCommand(nativeExecutablePath)
  ]
  const missing: string[] = []
  let presentCount = 0
  let nativePresent = false
  for (const event of GROK_EVENTS) {
    const definitions = Array.isArray(config.hooks?.[event.eventName])
      ? config.hooks![event.eventName]!
      : []
    const matched = definitions
      .flatMap(grokDefinitionCommands)
      .filter(isManagedCommand)
      .filter((command) => acceptedCommands.includes(command))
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
  return { agent: 'grok', state, configPath, managedHooksPresent, detail }
}
