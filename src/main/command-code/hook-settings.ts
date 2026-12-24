import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  buildManagedCommandHook,
  type HookDefinition,
  type HooksConfig
} from '../agent-hooks/installation/configuration/hook-config-schema'
import {
  createManagedCommandMatcher,
  removeManagedCommands
} from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { getSharedManagedScriptPath } from '../agent-hooks/installation/scripts/managed-hook-script-path'
import {
  isPlainObject,
  type readHooksJson
} from '../agent-hooks/installation/configuration/hooks-json-read'
import { wrapPosixHookCommand } from '../agent-hooks/installation/commands/posix-hook-command'
import { wrapWindowsBatchHookCommand } from '../agent-hooks/installation/commands/windows-direct-cmd-hook-command'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import {
  buildNativeHookCommand,
  isNativeHookCommand
} from '../agent-hooks/installation/commands/native-hook-command'

export const COMMAND_CODE_EVENTS = [
  {
    eventName: 'PreToolUse',
    definition: { matcher: '.*', hooks: [{ type: 'command', command: '' }] }
  },
  {
    eventName: 'PostToolUse',
    definition: { matcher: '.*', hooks: [{ type: 'command', command: '' }] }
  },
  { eventName: 'Stop', definition: { hooks: [{ type: 'command', command: '' }] } }
] as const

export function getConfigPath(): string {
  return join(homedir(), '.commandcode', 'settings.json')
}

export function getManagedScriptFileName(): string {
  return process.platform === 'win32' ? 'command-code-hook.cmd' : 'command-code-hook.sh'
}

export function getManagedScriptPath(): string {
  return getSharedManagedScriptPath(getManagedScriptFileName())
}

export function getManagedCommand(scriptPath: string): string {
  return process.platform === 'win32'
    ? wrapWindowsBatchHookCommand(scriptPath)
    : getPosixManagedCommand(scriptPath)
}

export function getPosixManagedCommand(scriptPath: string): string {
  return wrapPosixHookCommand(scriptPath)
}

export function getLegacyScriptPaths(): string[] {
  return ['command-code-hook.sh', 'command-code-hook.cmd', 'command-code-hook.ps1'].map(
    getSharedManagedScriptPath
  )
}

export function getNativeExecutablePath(): string {
  return getInstalledNativeHookExecutablePath()
}

export function getNativeCommand(exePath: string): string {
  return buildNativeHookCommand(exePath, 'command-code')
}

export function commandCodeDefinitionCommands(definition: unknown): string[] {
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

export function scanManagedCommandCodeHooks(
  config: HooksConfig,
  isManagedCommand: (command: string | undefined) => boolean
): { any: boolean; legacy: boolean } {
  const scan = { any: false, legacy: false }
  for (const definitions of Object.values(config.hooks ?? {})) {
    if (!Array.isArray(definitions)) {
      continue
    }
    for (const command of definitions.flatMap(commandCodeDefinitionCommands)) {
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

function previousCommandCodeManagedAsync(
  definitions: readonly HookDefinition[],
  isManagedCommand: (command: string | undefined) => boolean
): boolean | undefined {
  for (const definition of definitions) {
    if (!isPlainObject(definition)) {
      continue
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

export function buildInstalledConfig(
  config: NonNullable<ReturnType<typeof readHooksJson>>,
  command: string,
  scriptFileName: string
): void {
  const nextHooks = { ...config.hooks }
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)
  const managedEvents = new Set<string>(COMMAND_CODE_EVENTS.map((event) => event.eventName))

  // Remove retired Orca-managed entries while preserving user-authored hooks.
  for (const [eventName, definitions] of Object.entries(nextHooks)) {
    if (managedEvents.has(eventName) || !Array.isArray(definitions)) {
      continue
    }
    const cleaned = removeManagedCommands(definitions, isManagedCommand)
    if (cleaned.length === 0) {
      delete nextHooks[eventName]
    } else {
      nextHooks[eventName] = cleaned
    }
  }

  for (const event of COMMAND_CODE_EVENTS) {
    const current = Array.isArray(nextHooks[event.eventName]) ? nextHooks[event.eventName] : []
    const asyncFlag = previousCommandCodeManagedAsync(current, isManagedCommand)
    const cleaned = removeManagedCommands(current, isManagedCommand)
    const hook = buildManagedCommandHook(command)
    if (asyncFlag !== undefined) {
      hook.async = asyncFlag
    }
    const definition: HookDefinition = {
      ...event.definition,
      hooks: [hook]
    }
    nextHooks[event.eventName] = [...cleaned, definition]
  }

  config.hooks = nextHooks
}
