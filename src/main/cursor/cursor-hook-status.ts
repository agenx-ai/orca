import { existsSync } from 'node:fs'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import {
  hooksJsonErrorStatus,
  readHooksJsonWithRaw
} from '../agent-hooks/installation/configuration/hooks-json-read'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import { CURSOR_EVENTS } from './hook-events'
import {
  getCursorNativeCommand,
  getManagedCommand,
  hasStaleManagedCursorCommand,
  isCursorManagedCommand
} from './hook-script'
import {
  cursorDefinitionCommands,
  getCursorConfigPath,
  getCursorManagedScriptPath,
  getCursorNativeExecutablePath
} from './cursor-hook-config'

export const CURSOR_PARSE_ERROR_DETAIL = 'Could not parse Cursor hooks.json'

export function getCursorHookStatus(): AgentHookInstallStatus {
  const configPath = getCursorConfigPath()
  const scriptPath = getCursorManagedScriptPath()
  const nativeExecutablePath = getCursorNativeExecutablePath()
  const { config, unparsable } = readHooksJsonWithRaw(configPath)
  if (!config) {
    return hooksJsonErrorStatus('cursor', configPath, CURSOR_PARSE_ERROR_DETAIL, unparsable)
  }

  const expectedByEvent = new Map<string, string[]>(
    CURSOR_EVENTS.map((eventName) => [
      eventName,
      [
        getManagedCommand(scriptPath, eventName),
        getCursorNativeCommand(nativeExecutablePath, eventName)
      ]
    ])
  )
  const missing: string[] = []
  let presentCount = 0
  let nativePresent = false
  for (const [eventName, acceptedCommands] of expectedByEvent) {
    const definitions = Array.isArray(config.hooks?.[eventName]) ? config.hooks![eventName]! : []
    const matched = definitions
      .flatMap(cursorDefinitionCommands)
      .filter(isCursorManagedCommand)
      .filter((command) => acceptedCommands.includes(command))
    if (matched.length > 0) {
      presentCount += 1
      if (matched.some(isNativeHookCommand)) {
        nativePresent = true
      }
    } else {
      missing.push(eventName)
    }
  }
  const staleManagedPresent = hasStaleManagedCursorCommand(config.hooks ?? {}, expectedByEvent)
  const managedHooksPresent = presentCount > 0 || staleManagedPresent
  let status: AgentHookInstallStatus
  if (missing.length === 0 && !staleManagedPresent) {
    status = { agent: 'cursor', state: 'installed', configPath, managedHooksPresent, detail: null }
  } else if (!managedHooksPresent) {
    status = {
      agent: 'cursor',
      state: 'not_installed',
      configPath,
      managedHooksPresent,
      detail: null
    }
  } else {
    const detail =
      missing.length > 0
        ? `Managed hook missing for events: ${missing.join(', ')}`
        : 'Stale managed hook entries need cleanup'
    status = { agent: 'cursor', state: 'partial', configPath, managedHooksPresent, detail }
  }
  if (status.state === 'installed' && nativePresent && !existsSync(nativeExecutablePath)) {
    status = {
      ...status,
      state: 'partial',
      detail: 'Managed native hook executable is missing'
    }
  }
  return status
}
