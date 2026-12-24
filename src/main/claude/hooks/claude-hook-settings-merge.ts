import type {
  HookCommandConfig,
  HooksConfig
} from '../../agent-hooks/installation/configuration/hook-config-schema'
import {
  createManagedCommandMatcher,
  removeManagedCommands,
  withPreviousManagedAsync
} from '../../agent-hooks/installation/commands/managed-hook-command-matching'
import { isPlainObject } from '../../agent-hooks/installation/configuration/hooks-json-read'
import { withPlannedAsync, type ClaudeManagedHookPlan } from './claude-managed-hook-events'
import {
  claudeManagedHookForms,
  withClaudeAsyncPermissionRequest
} from './claude-async-permission-request'
import { getManagedScriptFileName, getStatusLineScriptFileName } from './claude-hook-install-config'

export function hasSameManagedHookInvocation(
  actual: HookCommandConfig,
  expected: HookCommandConfig
): boolean {
  return (
    actual.command === expected.command &&
    actual.shell === expected.shell &&
    JSON.stringify(actual.args ?? []) === JSON.stringify(expected.args ?? [])
  )
}

/** Report the first matching invocation form per event, or list the event as missing. */
export function findManagedEventHookForms(
  config: HooksConfig,
  eventNames: string[],
  formsFor: (eventName: string) => HookCommandConfig[]
): { missing: string[]; matchedForms: number[] } {
  const missing: string[] = []
  const matchedForms: number[] = []
  for (const eventName of eventNames) {
    const definitions = config.hooks?.[eventName]
    const hooks = Array.isArray(definitions)
      ? definitions.flatMap((definition) => definition.hooks ?? [])
      : []
    const form = claudeManagedHookForms(eventName, formsFor(eventName)).findIndex((expected) =>
      hooks.some((hook) => hasSameManagedHookInvocation(hook, expected))
    )
    if (form === -1) {
      missing.push(eventName)
    } else {
      matchedForms.push(form)
    }
  }
  return { missing, matchedForms }
}

export function applyManagedHooks(
  config: HooksConfig,
  hookForEvent: (eventName: string) => HookCommandConfig,
  scriptFileName: string,
  plan: ClaudeManagedHookPlan,
  posixCommands: boolean
): HooksConfig {
  const nextHooks = { ...config.hooks }
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)

  for (const event of plan.install) {
    const current = nextHooks[event.eventName]
    const previous = Array.isArray(current) ? current : []
    const hook = withClaudeAsyncPermissionRequest(
      event.eventName,
      withPlannedAsync(plan, event.eventName, hookForEvent(event.eventName), (planned) =>
        withPreviousManagedAsync(planned, previous, isManagedCommand)
      ),
      posixCommands
    )
    const cleaned = removeManagedCommands(previous, isManagedCommand)
    nextHooks[event.eventName] = [...cleaned, { ...event.definition, hooks: [hook] }]
  }

  for (const event of plan.retire) {
    const current = nextHooks[event.eventName]
    if (!Array.isArray(current) || current.length === 0) {
      continue
    }
    const cleaned = removeManagedCommands(current, isManagedCommand)
    if (cleaned.length === 0) {
      delete nextHooks[event.eventName]
    } else {
      nextHooks[event.eventName] = cleaned
    }
  }

  return { ...config, hooks: nextHooks }
}

export type StatusLineSlotState = 'managed' | 'user' | 'empty'

// An empty slot after a prior install is a user opt-out, distinct from a fresh empty slot.
export function getStatusLineSlotState(
  config: HooksConfig,
  scriptFileName = getStatusLineScriptFileName()
): StatusLineSlotState {
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)
  const current = config.statusLine
  const currentCommand =
    isPlainObject(current) && typeof current.command === 'string' ? current.command : null
  if (!currentCommand) {
    return 'empty'
  }
  return isManagedCommand(currentCommand) ? 'managed' : 'user'
}

// A user-owned status line takes precedence over Orca's usage feed.
export function applyManagedStatusLine(
  config: HooksConfig,
  command: string,
  scriptFileName = getStatusLineScriptFileName()
): HooksConfig {
  if (getStatusLineSlotState(config, scriptFileName) === 'user') {
    return config
  }
  return { ...config, statusLine: { type: 'command', command } }
}

export function removeManagedStatusLine(
  config: HooksConfig,
  scriptFileName = getStatusLineScriptFileName()
): { config: HooksConfig; changed: boolean } {
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)
  const current = config.statusLine
  const currentCommand =
    isPlainObject(current) && typeof current.command === 'string' ? current.command : null
  if (!currentCommand || !isManagedCommand(currentCommand)) {
    return { config, changed: false }
  }
  const next = { ...config }
  delete next.statusLine
  return { config: next, changed: true }
}

export function removeManagedHooks(
  config: HooksConfig,
  scriptFileName = getManagedScriptFileName()
): {
  config: HooksConfig
  changed: boolean
} {
  const nextHooks = { ...config.hooks }
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)
  let changed = false

  for (const [eventName, definitions] of Object.entries(nextHooks)) {
    if (!Array.isArray(definitions)) {
      continue
    }
    const cleaned = removeManagedCommands(definitions, isManagedCommand)
    if (JSON.stringify(cleaned) !== JSON.stringify(definitions)) {
      changed = true
    }
    if (cleaned.length === 0) {
      delete nextHooks[eventName]
    } else {
      nextHooks[eventName] = cleaned
    }
  }

  return {
    config: { ...config, hooks: nextHooks },
    changed
  }
}
