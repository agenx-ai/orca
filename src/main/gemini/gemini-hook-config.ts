import {
  buildManagedCommandHook,
  MANAGED_HOOK_TIMEOUT_MILLISECONDS,
  type HookDefinition,
  type HooksConfig
} from '../agent-hooks/installation/configuration/hook-config-schema'
import {
  createManagedCommandMatcher,
  removeManagedCommands
} from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { isPlainObject } from '../agent-hooks/installation/configuration/hooks-json-read'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'

// Gemini has no permission-prompt hook, so approvals cannot produce an Orca waiting state.
// Gemini uses BeforeTool; remove stale Claude-style PreToolUse registrations below.
export const GEMINI_EVENTS = ['BeforeAgent', 'AfterAgent', 'AfterTool', 'BeforeTool'] as const

export function geminiEventCommands(definitions: readonly HookDefinition[]): string[] {
  return definitions.flatMap((definition) =>
    isPlainObject(definition) && Array.isArray(definition.hooks)
      ? definition.hooks.flatMap((hook) =>
          isPlainObject(hook) && typeof hook.command === 'string' ? [hook.command] : []
        )
      : []
  )
}

export function scanManagedGeminiHooks(
  config: HooksConfig,
  isManagedCommand: (command: string | undefined) => boolean
): { any: boolean; legacy: boolean } {
  const scan = { any: false, legacy: false }
  for (const definitions of Object.values(config.hooks ?? {})) {
    if (!Array.isArray(definitions)) {
      continue
    }
    for (const command of geminiEventCommands(definitions)) {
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

function previousGeminiManagedAsync(
  definitions: readonly HookDefinition[],
  isManagedCommand: (command: string | undefined) => boolean
): boolean | undefined {
  for (const definition of definitions) {
    if (!isPlainObject(definition) || !Array.isArray(definition.hooks)) {
      continue
    }
    for (const hook of definition.hooks) {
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

/** Orca's Gemini hooks replace any it wrote earlier; the user's own hooks stay. */
export function withManagedGeminiHooks(
  config: HooksConfig,
  command: string,
  scriptFileName: string
): HooksConfig['hooks'] {
  // Match filenames so moved scripts replace stale registrations rather than duplicating them.
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)
  const nextHooks = { ...config.hooks }
  const managedEvents = new Set<string>(GEMINI_EVENTS)

  for (const [eventName, definitions] of Object.entries(nextHooks)) {
    if (managedEvents.has(eventName)) {
      continue
    }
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

  for (const eventName of GEMINI_EVENTS) {
    const current = Array.isArray(nextHooks[eventName]) ? nextHooks[eventName] : []
    const asyncFlag = previousGeminiManagedAsync(current, isManagedCommand)
    const cleaned = removeManagedCommands(current, isManagedCommand)
    const hook = buildManagedCommandHook(command, MANAGED_HOOK_TIMEOUT_MILLISECONDS)
    if (asyncFlag !== undefined) {
      hook.async = asyncFlag
    }
    const definition: HookDefinition = {
      // Gemini hook timeouts use milliseconds.
      hooks: [hook]
    }
    nextHooks[eventName] = [...cleaned, definition]
  }
  return nextHooks
}
