import { existsSync, readFileSync } from 'node:fs'
import type {
  AgentHookInstallState,
  AgentHookInstallStatus
} from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import { parseJcodeHooksTable, type JcodeHooksResult, type JcodeHooksTable } from './hook-config'
import {
  getJcodeConfigPath,
  getJcodeManagedCommand,
  getJcodeManagedScriptFileName,
  getJcodeManagedScriptPath,
  getJcodeNativeManagedCommand,
  JCODE_HOOK_EVENTS
} from './hook-settings'

export function readJcodeHooksTable(configPath: string): JcodeHooksResult {
  if (!existsSync(configPath)) {
    return {}
  }
  try {
    return parseJcodeHooksTable(readFileSync(configPath, 'utf-8'))
  } catch {
    return 'read'
  }
}

export function scanJcodeHooksTable(
  table: JcodeHooksTable,
  isManagedCommand: (command: string | undefined) => boolean
): { any: boolean; legacy: boolean } {
  const scan = { any: false, legacy: false }
  for (const value of Object.values(table)) {
    const commands = typeof value === 'string' ? [value] : value
    for (const command of commands) {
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

export function buildJcodeHookStatus(): AgentHookInstallStatus {
  const configPath = getJcodeConfigPath()
  const scriptPath = getJcodeManagedScriptPath()
  const nativeExecutablePath = getInstalledNativeHookExecutablePath()
  const table = readJcodeHooksTable(configPath)
  if (typeof table === 'string') {
    return {
      agent: 'jcode',
      state: 'error',
      configPath,
      managedHooksPresent: false,
      failureKind: table,
      detail: 'Could not parse jcode config.toml [hooks] table'
    }
  }
  const scriptPresent = existsSync(scriptPath)
  const nativeCommand = getJcodeNativeManagedCommand(nativeExecutablePath)
  const legacyCommand = getJcodeManagedCommand(scriptPath)
  const isManaged = createManagedCommandMatcher(getJcodeManagedScriptFileName())
  const missing: string[] = []
  const outdated: string[] = []
  const userOwned: string[] = []
  let managedCount = 0
  let nativePresent = false
  let legacyPresent = false
  for (const event of JCODE_HOOK_EVENTS) {
    const value = table[event]
    const commands = typeof value === 'string' ? [value] : (value ?? [])
    const managedCommands = commands.filter(isManaged)
    if (managedCommands.some(isNativeHookCommand)) {
      nativePresent = true
    }
    if (managedCommands.some((command) => !isNativeHookCommand(command))) {
      legacyPresent = true
    }
    const current =
      managedCommands.length === 1 &&
      (managedCommands[0] === nativeCommand || managedCommands[0] === legacyCommand)
        ? managedCommands[0]
        : undefined
    // A stale duplicate beside the current command still runs, so only a lone current entry counts.
    if (current !== undefined) {
      managedCount += 1
    } else if (managedCommands.length > 0) {
      outdated.push(event)
    } else if (typeof value === 'string') {
      userOwned.push(event)
    } else {
      // Install appends Orca to user arrays, so they count as missing rather than user-owned.
      missing.push(event)
    }
  }
  const hasManagedEntries = managedCount > 0 || outdated.length > 0
  const managedHooksPresent = hasManagedEntries || scriptPresent
  const nativeMissing = nativePresent && !existsSync(nativeExecutablePath)
  const legacyMissing = legacyPresent && !existsSync(scriptPath)
  let state: AgentHookInstallState
  let detail: string | null
  if (managedCount === JCODE_HOOK_EVENTS.length && !nativeMissing && !legacyMissing) {
    state = 'installed'
    detail = null
  } else if (!hasManagedEntries && missing.length === JCODE_HOOK_EVENTS.length) {
    state = 'not_installed'
    detail = null
  } else {
    state = 'partial'
    const parts: string[] = []
    if (nativeMissing) {
      parts.push('Managed native hook executable is missing')
    }
    if (legacyMissing) {
      parts.push('Managed hook script missing')
    }
    if (outdated.length > 0) {
      parts.push(`Managed hook command outdated for events: ${outdated.join(', ')}`)
    }
    if (missing.length > 0) {
      parts.push(`Managed hook missing for events: ${missing.join(', ')}`)
    }
    if (userOwned.length > 0) {
      parts.push(`User-owned hooks kept for events: ${userOwned.join(', ')}`)
    }
    detail = parts.join('; ')
  }
  return { agent: 'jcode', state, configPath, managedHooksPresent, hasManagedEntries, detail }
}
