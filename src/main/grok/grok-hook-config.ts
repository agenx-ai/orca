import {
  buildManagedCommandHook,
  type HookDefinition,
  type HooksConfig
} from '../agent-hooks/installation/configuration/hook-config-schema'
import {
  createManagedCommandMatcher,
  removeManagedCommands
} from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { isPlainObject } from '../agent-hooks/installation/configuration/hooks-json-read'

export const GROK_TOOL_EVENT_MATCHER = '.*'

export const GROK_EVENTS = [
  { eventName: 'SessionStart', definition: { hooks: [{ type: 'command', command: '' }] } },
  { eventName: 'UserPromptSubmit', definition: { hooks: [{ type: 'command', command: '' }] } },
  { eventName: 'Stop', definition: { hooks: [{ type: 'command', command: '' }] } },
  { eventName: 'StopCancelled', definition: { hooks: [{ type: 'command', command: '' }] } },
  { eventName: 'StopFailure', definition: { hooks: [{ type: 'command', command: '' }] } },
  { eventName: 'SessionEnd', definition: { hooks: [{ type: 'command', command: '' }] } },
  {
    // PreToolUse exposes in-flight tools and question waits that PostToolUse cannot observe.
    eventName: 'PreToolUse',
    definition: { matcher: GROK_TOOL_EVENT_MATCHER, hooks: [{ type: 'command', command: '' }] }
  },
  {
    eventName: 'PostToolUse',
    definition: { matcher: GROK_TOOL_EVENT_MATCHER, hooks: [{ type: 'command', command: '' }] }
  },
  {
    eventName: 'PostToolUseFailure',
    definition: { matcher: GROK_TOOL_EVENT_MATCHER, hooks: [{ type: 'command', command: '' }] }
  },
  { eventName: 'Notification', definition: { hooks: [{ type: 'command', command: '' }] } }
] as const

function previousGrokManagedAsync(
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

export function buildInstalledGrokConfig(
  config: HooksConfig,
  command: string,
  scriptFileName: string
): void {
  const nextHooks = { ...config.hooks }
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)
  const managedEvents = new Set<string>(GROK_EVENTS.map((event) => event.eventName))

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

  for (const event of GROK_EVENTS) {
    const current = Array.isArray(nextHooks[event.eventName]) ? nextHooks[event.eventName] : []
    const asyncFlag = previousGrokManagedAsync(current, isManagedCommand)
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
