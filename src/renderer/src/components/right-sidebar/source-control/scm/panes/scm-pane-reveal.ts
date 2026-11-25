import type { ScmPaneId } from '@/lib/source-control/scm-view/scm-layout-persistence'

const listeners = new Set<(id: ScmPaneId) => void>()

/** A mounted ScmPaneStack shows and expands its pane `id` when asked. */
export function subscribeScmPaneReveal(listener: (id: ScmPaneId) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Shows (if hidden) and expands (if collapsed) pane `id` of the mounted stack. */
export function revealScmPane(id: ScmPaneId): void {
  for (const listener of listeners) {
    listener(id)
  }
}
