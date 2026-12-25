import { isPlainObject } from '../configuration/hooks-json-read'
import { hasNonEmptySiblingArgs } from './managed-hook-command-matching'
import { isNativeHookCommand } from './native-hook-command'

type ManagedCommandTest = (command: string | undefined) => boolean

const DIRECT_COMMAND_KEYS = ['command', 'bash', 'powershell'] as const

/** Swaps the Orca legacy commands an entry already holds; every other field stays as configured. */
function upgradeEntry(
  entry: unknown,
  nativeCommand: string,
  isManagedCommand: ManagedCommandTest
): unknown {
  if (!isPlainObject(entry)) {
    return entry
  }
  const next: Record<string, unknown> = { ...entry }
  let changed = false
  for (const key of DIRECT_COMMAND_KEYS) {
    const value = entry[key]
    if (
      typeof value === 'string' &&
      !hasNonEmptySiblingArgs(entry) &&
      isManagedCommand(value) &&
      !isNativeHookCommand(value)
    ) {
      next[key] = nativeCommand
      changed = true
    }
  }
  if (Array.isArray(entry.hooks)) {
    const hooks = upgradeManagedHookEntries(entry.hooks, nativeCommand, isManagedCommand)
    if (hooks !== entry.hooks) {
      next.hooks = hooks
      changed = true
    }
  }
  return changed ? next : entry
}

/** Returns the same array when nothing needed upgrading. */
function upgradeManagedHookEntries(
  entries: unknown[],
  nativeCommand: string,
  isManagedCommand: ManagedCommandTest
): unknown[] {
  const next = entries.map((entry) => upgradeEntry(entry, nativeCommand, isManagedCommand))
  return next.some((entry, index) => entry !== entries[index]) ? next : entries
}

/** Refresh-only upgrade: never adds events or reorders entries. Returns the same map when unchanged. */
export function upgradeManagedHookEvents<T extends Record<string, unknown>>(
  events: T,
  commandForEvent: (eventName: string) => string,
  isManagedCommand: ManagedCommandTest
): T {
  let changed = false
  const next = Object.fromEntries(
    Object.entries(events).map(([eventName, entries]) => {
      if (!Array.isArray(entries)) {
        return [eventName, entries]
      }
      const upgraded = upgradeManagedHookEntries(
        entries,
        commandForEvent(eventName),
        isManagedCommand
      )
      changed ||= upgraded !== entries
      return [eventName, upgraded]
    })
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only command strings are replaced, so every event keeps its shape.
  return changed ? (next as T) : events
}
