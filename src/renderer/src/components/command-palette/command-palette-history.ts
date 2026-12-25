import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'orca.command-palette-history.v1'
// VS Code's `workbench.commandPalette.history` default.
const MAX_HISTORY = 50
let history: readonly string[] | undefined
const listeners = new Set<() => void>()

/** Most recent first, without duplicates, capped like VS Code's CommandsHistory. */
export function pushCommandHistory(entries: readonly string[], actionId: string): string[] {
  return [actionId, ...entries.filter((entry) => entry !== actionId)].slice(0, MAX_HISTORY)
}

export function readCommandPaletteHistory(): readonly string[] {
  if (history) {
    return history
  }
  history = []
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (Array.isArray(saved)) {
      history = saved
        .filter((entry: unknown): entry is string => typeof entry === 'string')
        .slice(0, MAX_HISTORY)
    }
  } catch {
    // Storage may be unavailable; session history still works.
  }
  return history
}

export function recordCommandPaletteRun(actionId: string): void {
  history = pushCommandHistory(readCommandPaletteHistory(), actionId)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(history))
  } catch {
    // Storage may be unavailable; session history still works.
  }
  for (const listener of listeners) {
    listener()
  }
}

function subscribeCommandPaletteHistory(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useCommandPaletteHistory(): readonly string[] {
  return useSyncExternalStore(subscribeCommandPaletteHistory, readCommandPaletteHistory)
}
