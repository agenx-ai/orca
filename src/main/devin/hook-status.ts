import { existsSync } from 'node:fs'
import type { ParseError } from 'jsonc-parser'
import type {
  AgentHookInstallState,
  AgentHookInstallStatus
} from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import {
  hooksJsonErrorStatus,
  isPlainObject
} from '../agent-hooks/installation/configuration/hooks-json-read'
import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { DEVIN_EVENTS, getDevinConfigPath, getDevinManagedScriptFileName } from './hook-settings'
import {
  mergeHookInstallDetail,
  readConfigFromOrcaOverlapDetail,
  readDevinHooksConfig
} from './hook-config-json'

function devinEventCommands(definitions: readonly unknown[]): string[] {
  return definitions.flatMap((definition) =>
    isPlainObject(definition) && Array.isArray(definition.hooks)
      ? definition.hooks.flatMap((hook) =>
          isPlainObject(hook) && typeof hook.command === 'string' ? [hook.command] : []
        )
      : []
  )
}

export function scanManagedDevinHooks(
  config: NonNullable<ReturnType<typeof readDevinHooksConfig>>,
  isManagedCommand: (command: string | undefined) => boolean
): { any: boolean; legacy: boolean } {
  const scan = { any: false, legacy: false }
  for (const definitions of Object.values(config.hooks ?? {})) {
    if (!Array.isArray(definitions)) {
      continue
    }
    for (const command of devinEventCommands(definitions)) {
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

export function devinConfigError(configPath: string, errors: ParseError[]): AgentHookInstallStatus {
  return hooksJsonErrorStatus(
    'devin',
    configPath,
    'Could not parse Devin config.json',
    errors.length > 0
  )
}

export function buildDevinHookStatus(): AgentHookInstallStatus {
  const configPath = getDevinConfigPath()
  const nativeExecutablePath = getInstalledNativeHookExecutablePath()
  const errors: ParseError[] = []
  const config = readDevinHooksConfig(configPath, errors)
  if (!config) {
    return devinConfigError(configPath, errors)
  }

  const isManagedCommand = createManagedCommandMatcher(getDevinManagedScriptFileName())
  const missing: string[] = []
  let presentCount = 0
  let nativePresent = false
  for (const event of DEVIN_EVENTS) {
    const definitions = Array.isArray(config.hooks?.[event.eventName])
      ? config.hooks![event.eventName]!
      : []
    const matched = devinEventCommands(definitions).filter(isManagedCommand)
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
  return {
    agent: 'devin',
    state,
    configPath,
    managedHooksPresent,
    detail: mergeHookInstallDetail(detail, readConfigFromOrcaOverlapDetail(config))
  }
}
