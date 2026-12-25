import { wrapPosixHookCommand } from '../agent-hooks/installation/commands/posix-hook-command'
import { wrapWindowsHookCommand } from '../agent-hooks/installation/commands/windows-hook-command'
import {
  buildPosixNativeHookCommand,
  buildWindowsNativeHookCommand
} from '../agent-hooks/installation/commands/native-hook-command'
import { isPlainObject } from '../agent-hooks/installation/configuration/hooks-json-read'
import type { HookDefinition } from '../agent-hooks/installation/configuration/hook-config-schema'
import { wrapWindowsDirectCmdHookCommand } from '../agent-hooks/installation/commands/windows-direct-cmd-hook-command'
import { getWindowsSystem32Path } from '../agent-hooks/installation/commands/windows-powershell-hook-launcher'

// VS Code-compatible PascalCase names reuse the hook server's event normalization.
export const COPILOT_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  // This event is documented only in camelCase; the wrapper supplies its name for normalization.
  'subagentStart',
  'SubagentStop',
  'PreCompact',
  'Stop',
  'ErrorOccurred',
  'PermissionRequest',
  'Notification'
] as const

// The script answers {} before any guard, so the skipped-script path answers the same.
export function getPosixManagedCommand(scriptPath: string, eventName: string): string {
  return wrapPosixHookCommand(
    scriptPath,
    { ORCA_COPILOT_HOOK_EVENT: eventName },
    { fallbackStdout: '{}' }
  )
}

export function getManagedCommand(scriptPath: string, eventName: string): string {
  if (process.platform !== 'win32') {
    return getPosixManagedCommand(scriptPath, eventName)
  }
  // Arguments survive runners that ignore hook env maps and keep managed commands distinct per event.
  const direct = wrapWindowsDirectCmdHookCommand(scriptPath)
  // /d suppresses cmd AutoRun output that would corrupt the {} response Copilot parses.
  return direct
    ? `${getWindowsSystem32Path('cmd.exe')} /d /c ${direct} ${eventName}`
    : wrapWindowsHookCommand(scriptPath, { ORCA_COPILOT_HOOK_EVENT: eventName })
}

export function getCopilotNativeCommand(exePath: string, eventName: string): string {
  return process.platform === 'win32'
    ? buildWindowsNativeHookCommand(exePath, 'copilot', {
        args: [eventName],
        fallbackStdout: '{}',
        shell: 'powershell'
      })
    : buildPosixNativeHookCommand('copilot', { args: [eventName], fallbackStdout: '{}' })
}

export function copilotDefinitionCommands(definition: unknown): string[] {
  if (!isPlainObject(definition)) {
    return []
  }
  return [
    ...(hasNonEmptySiblingArgs(definition)
      ? []
      : [definition.command, definition.bash, definition.powershell]),
    ...(Array.isArray(definition.hooks)
      ? definition.hooks.map((hook: unknown) =>
          isPlainObject(hook) && !hasNonEmptySiblingArgs(hook) ? hook.command : undefined
        )
      : [])
  ].filter((command): command is string => typeof command === 'string')
}

export function getManagedHookDefinition(command: string): HookDefinition {
  return process.platform === 'win32'
    ? { type: 'command', powershell: command, timeoutSec: 5 }
    : { type: 'command', bash: command, timeoutSec: 5 }
}

function hasNonEmptySiblingArgs(record: Record<string, unknown>): boolean {
  return record.args !== undefined && !(Array.isArray(record.args) && record.args.length === 0)
}

export function definitionHasCurrentCommand(definition: HookDefinition, command: string): boolean {
  if (!isPlainObject(definition)) {
    return false
  }
  const matchesDirect =
    !hasNonEmptySiblingArgs(definition) &&
    (definition.command === command ||
      definition.bash === command ||
      definition.powershell === command)
  return (
    matchesDirect ||
    (Array.isArray(definition.hooks) &&
      definition.hooks.some(
        (hook) => isPlainObject(hook) && !hasNonEmptySiblingArgs(hook) && hook.command === command
      ))
  )
}

export function definitionHasStaleManagedCommand(
  definition: HookDefinition,
  currentCommand: string | null,
  isManagedCommand: (command: string | undefined) => boolean
): boolean {
  if (!isPlainObject(definition)) {
    return false
  }
  const commands = hasNonEmptySiblingArgs(definition)
    ? []
    : [definition.command, definition.bash, definition.powershell]
  if (commands.some((command) => isManagedCommand(command) && command !== currentCommand)) {
    return true
  }
  return (
    Array.isArray(definition.hooks) &&
    definition.hooks.some(
      (hook) =>
        isPlainObject(hook) &&
        !hasNonEmptySiblingArgs(hook) &&
        isManagedCommand(hook.command) &&
        hook.command !== currentCommand
    )
  )
}

export function definitionsChanged(before: HookDefinition[], after: HookDefinition[]): boolean {
  return (
    before.length !== after.length ||
    after.some((definition, index) => definition !== before[index])
  )
}
