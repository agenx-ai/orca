import { useSyncExternalStore } from 'react'

// Session-only language choices from the status bar, keyed by model URI so a reopened file keeps it.
const overrides = new Map<string, string>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Null returns the file to its detected language. */
export function setEditorLanguageOverride(modelUri: string, languageId: string | null): void {
  if (languageId === null) {
    overrides.delete(modelUri)
  } else {
    overrides.set(modelUri, languageId)
  }
  for (const listener of listeners) {
    listener()
  }
}

export function useEditorLanguageOverride(modelUri: string, language: string): string {
  return useSyncExternalStore(subscribe, () => overrides.get(modelUri)) ?? language
}
