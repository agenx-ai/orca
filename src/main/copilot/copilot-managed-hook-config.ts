import {
  createManagedCommandMatcher,
  removeManagedCommands
} from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import { isPlainObject } from '../agent-hooks/installation/configuration/hooks-json-read'
import {
  COPILOT_EVENTS,
  copilotDefinitionCommands,
  getManagedHookDefinition
} from './copilot-managed-hook-definitions'
import { getManagedScriptFileName } from './copilot-managed-script'

export function scanManagedCopilotHooks(
  config: Record<string, unknown>,
  isManagedCommand: (command: string | undefined) => boolean
): { any: boolean; legacy: boolean } {
  const scan = { any: false, legacy: false }
  const hooks = isPlainObject(config.hooks) ? config.hooks : {}
  for (const definitions of Object.values(hooks)) {
    if (!Array.isArray(definitions)) {
      continue
    }
    for (const command of definitions.flatMap(copilotDefinitionCommands)) {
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

function previousCopilotManagedAsync(
  definitions: readonly unknown[],
  isManagedCommand: (command: string | undefined) => boolean
): boolean | undefined {
  for (const definition of definitions) {
    if (!isPlainObject(definition)) {
      continue
    }
    const definitionManaged = copilotDefinitionCommands(definition).some(isManagedCommand)
    if (definitionManaged && typeof definition.async === 'boolean') {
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

export function applyCopilotManagedHooks(
  config: Record<string, unknown>,
  commandForEvent: (eventName: string) => string
): void {
  const nextHooks: Record<string, unknown> = isPlainObject(config.hooks) ? { ...config.hooks } : {}
  const managedEvents = new Set<string>(COPILOT_EVENTS)
  const isManagedCommand = createManagedCommandMatcher(getManagedScriptFileName())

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

  for (const eventName of COPILOT_EVENTS) {
    const current = Array.isArray(nextHooks[eventName]) ? nextHooks[eventName] : []
    const asyncFlag = previousCopilotManagedAsync(current, isManagedCommand)
    const cleaned = removeManagedCommands(current, isManagedCommand)
    const definition = getManagedHookDefinition(commandForEvent(eventName))
    if (asyncFlag !== undefined) {
      definition.async = asyncFlag
    }
    nextHooks[eventName] = [...cleaned, definition]
  }

  config.version = 1
  delete config.disableAllHooks
  config.hooks = nextHooks
}
