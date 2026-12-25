import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  buildManagedCommandDefinition,
  type HookDefinition,
  type HooksConfig
} from '../agent-hooks/installation/configuration/hook-config-schema'
import {
  hasNonEmptySiblingArgs,
  hookDefinitionHasManagedCommand,
  removeManagedCommands
} from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { getSharedManagedScriptPath } from '../agent-hooks/installation/scripts/managed-hook-script-path'
import {
  isPlainObject,
  parseHooksJsonText
} from '../agent-hooks/installation/configuration/hooks-json-read'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import { CURSOR_EVENTS, type CursorEvent } from './hook-events'
import {
  getCursorNativeCommand,
  getManagedCommand,
  getWindowsPromptWrapperScriptPath,
  isCursorManagedCommand
} from './hook-script'

// Managed hooks on events outside this set are retired; strip them so upgrades stop invoking them.
export const MANAGED_CURSOR_EVENTS: ReadonlySet<string> = new Set(CURSOR_EVENTS)

export function getCursorConfigPath(): string {
  return join(homedir(), '.cursor', 'hooks.json')
}

export function getCursorManagedScriptFileName(): string {
  return process.platform === 'win32' ? 'cursor-hook.cmd' : 'cursor-hook.sh'
}

export function getCursorManagedScriptPath(): string {
  return getSharedManagedScriptPath(getCursorManagedScriptFileName())
}

export function getCursorLegacyScriptPaths(scriptPath: string): string[] {
  return [
    getSharedManagedScriptPath('cursor-hook.sh'),
    getSharedManagedScriptPath('cursor-hook.cmd'),
    getSharedManagedScriptPath('cursor-hook.ps1'),
    getWindowsPromptWrapperScriptPath(scriptPath)
  ]
}

export function getCursorNativeExecutablePath(): string {
  return getInstalledNativeHookExecutablePath()
}

export function cursorDefinitionCommands(definition: HookDefinition): string[] {
  if (!isPlainObject(definition)) {
    return []
  }
  return [
    ...(hasNonEmptySiblingArgs(definition)
      ? []
      : [definition.command, definition.bash, definition.powershell]),
    ...(Array.isArray(definition.hooks)
      ? definition.hooks.map((hook) =>
          isPlainObject(hook) && !hasNonEmptySiblingArgs(hook) ? hook.command : undefined
        )
      : [])
  ].filter((command): command is string => typeof command === 'string')
}

export function scanManagedCursorHooks(
  config: HooksConfig,
  isManagedCommand: (command: string | undefined) => boolean
): { any: boolean; legacy: boolean } {
  const scan = { any: false, legacy: false }
  for (const definitions of Object.values(config.hooks ?? {})) {
    if (!Array.isArray(definitions)) {
      continue
    }
    for (const command of definitions.flatMap(cursorDefinitionCommands)) {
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

export function previousCursorManagedAsync(
  definitions: readonly HookDefinition[],
  isManagedCommand: (command: string | undefined) => boolean
): boolean | undefined {
  for (const definition of definitions) {
    if (!isPlainObject(definition)) {
      continue
    }
    if (
      typeof definition.async === 'boolean' &&
      hookDefinitionHasManagedCommand(definition, isManagedCommand)
    ) {
      return definition.async
    }
    for (const hook of Array.isArray(definition.hooks) ? definition.hooks : []) {
      if (
        isPlainObject(hook) &&
        typeof hook.command === 'string' &&
        isManagedCommand(hook.command) &&
        typeof hook.async === 'boolean'
      ) {
        return hook.async
      }
    }
  }
  return undefined
}

export function upgradeManagedCursorConfig(
  config: HooksConfig,
  nativeExePath: string,
  isManagedCommand: (command: string | undefined) => boolean
): { config: HooksConfig; changed: boolean } {
  const nextHooks = { ...config.hooks }
  let changed = false
  for (const [eventName, definitions] of Object.entries(nextHooks)) {
    if (!Array.isArray(definitions)) {
      continue
    }
    const managed = definitions.filter((definition) =>
      hookDefinitionHasManagedCommand(definition, isManagedCommand)
    )
    if (managed.length === 0) {
      continue
    }
    const event = CURSOR_EVENTS.find((candidate) => candidate === eventName)
    if (!event) {
      changed = true
      const cleaned = removeManagedCommands(definitions, isManagedCommand)
      if (cleaned.length === 0) {
        delete nextHooks[eventName]
      } else {
        nextHooks[eventName] = cleaned
      }
      continue
    }
    const expected = getCursorNativeCommand(nativeExePath, event)
    const only = managed.length === 1 && isPlainObject(managed[0]) ? managed[0] : undefined
    const nestedManaged =
      only !== undefined &&
      Array.isArray(only.hooks) &&
      only.hooks.some((hook) => isPlainObject(hook) && isCursorManagedCommand(hook.command))
    if (only?.command === expected && !nestedManaged) {
      continue
    }
    const asyncFlag = previousCursorManagedAsync(definitions, isManagedCommand)
    const cleaned = removeManagedCommands(definitions, isManagedCommand)
    // Cursor requires command directly on the definition.
    const definition: HookDefinition = buildManagedCommandDefinition(expected)
    if (asyncFlag !== undefined) {
      definition.async = asyncFlag
    }
    nextHooks[eventName] = [...cleaned, definition]
    changed = true
  }
  if (!changed) {
    return { config, changed: false }
  }
  const nextConfig: HooksConfig = { ...config, hooks: nextHooks }
  if (nextConfig.version === undefined) {
    nextConfig.version = 1
  }
  return { config: nextConfig, changed: true }
}

export type ManagedEntryScan = { events: CursorEvent[]; outdated: boolean }

// Events whose Orca entries differ from the single legacy or native entry; retired events always count.
export async function scanManagedEntries(
  configPath: string,
  scriptPath: string
): Promise<ManagedEntryScan> {
  const scan: ManagedEntryScan = { events: [], outdated: false }
  // A missing or unreadable file has no Orca entries to repair.
  const raw = await readFile(configPath, 'utf8').catch(() => null)
  const hooks = raw === null ? {} : (parseHooksJsonText(raw)?.hooks ?? {})
  for (const [eventName, definitions] of Object.entries(hooks)) {
    const managed = Array.isArray(definitions)
      ? definitions.filter((definition) =>
          hookDefinitionHasManagedCommand(definition, isCursorManagedCommand)
        )
      : []
    if (managed.length === 0) {
      continue
    }
    const event = CURSOR_EVENTS.find((candidate) => candidate === eventName)
    if (!event) {
      scan.outdated = true
      continue
    }
    const command = managed[0].command
    const isCurrent =
      command === getManagedCommand(scriptPath, event) ||
      (command !== undefined && isNativeHookCommand(command))
    if (managed.length > 1 || !isCurrent) {
      scan.events.push(event)
      scan.outdated = true
    }
  }
  return scan
}
