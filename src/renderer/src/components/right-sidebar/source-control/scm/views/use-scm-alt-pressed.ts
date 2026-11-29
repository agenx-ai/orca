import { useEffect, useSyncExternalStore } from 'react'

let altPressed = false
const listeners = new Set<() => void>()

function setAltPressed(value: boolean): void {
  if (altPressed !== value) {
    altPressed = value
    for (const notify of listeners) {
      notify()
    }
  }
}

function updateAlt(event: KeyboardEvent): void {
  if (event.key === 'Alt') {
    setAltPressed(event.type === 'keydown')
  }
}

function resetAlt(): void {
  setAltPressed(false)
}

/** Track the modifier even before a row reveals its actions. */
export function useTrackScmAlt(): void {
  useEffect(() => {
    window.addEventListener('keydown', updateAlt, true)
    window.addEventListener('keyup', updateAlt, true)
    window.addEventListener('blur', resetAlt)
    return () => {
      window.removeEventListener('keydown', updateAlt, true)
      window.removeEventListener('keyup', updateAlt, true)
      window.removeEventListener('blur', resetAlt)
      resetAlt()
    }
  }, [])
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify)
  return () => listeners.delete(notify)
}

export function useScmAltPressed(): boolean {
  return useSyncExternalStore(subscribe, () => altPressed)
}
