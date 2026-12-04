import { useSyncExternalStore } from 'react'

const revisions = new Map<string, number>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function invalidateScmStashes(repoKey: string): void {
  revisions.set(repoKey, (revisions.get(repoKey) ?? 0) + 1)
  for (const listener of listeners) {
    listener()
  }
}

export function useScmStashRevision(repoKey: string): number {
  return useSyncExternalStore(subscribe, () => revisions.get(repoKey) ?? 0)
}
