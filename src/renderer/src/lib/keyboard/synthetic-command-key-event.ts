// Keydowns the command palette presses for an action; pane-local key owners leave them alone.
const syntheticCommandKeyEvents = new WeakSet<Event>()

export function markSyntheticCommandKeyEvent(event: Event): void {
  syntheticCommandKeyEvents.add(event)
}

export function isSyntheticCommandKeyEvent(event: Event): boolean {
  return syntheticCommandKeyEvents.has(event)
}
