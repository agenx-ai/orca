import { isPlainObject } from '../agent-hooks/installation/configuration/hooks-json-read'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'

function droidDefinitionCommands(definition: unknown): string[] {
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

export function scanDroidEvents(
  events: unknown,
  isManagedCommand: (command: string | undefined) => boolean
): { any: boolean; legacy: boolean } {
  const scan = { any: false, legacy: false }
  if (!isPlainObject(events)) {
    return scan
  }
  for (const definitions of Object.values(events)) {
    if (!Array.isArray(definitions)) {
      continue
    }
    for (const command of definitions.flatMap(droidDefinitionCommands)) {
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
