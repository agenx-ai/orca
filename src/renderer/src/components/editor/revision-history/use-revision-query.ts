import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'

const MAX_CACHED = 100

/** History answers by request key, shared by every tab; a failed read is not kept. */
export type RevisionQueryCache<T> = { values: Map<string, T>; listeners: Set<() => void> }

export type RevisionQueryState<T> =
  | { status: 'idle' | 'loading' | 'failed' }
  | { status: 'ready'; value: T }

export function createRevisionQueryCache<T>(): RevisionQueryCache<T> {
  return { values: new Map(), listeners: new Set() }
}

function remember<T>(cache: RevisionQueryCache<T>, key: string, value: T): void {
  const { values } = cache
  values.delete(key)
  values.set(key, value)
  if (values.size > MAX_CACHED) {
    const oldest = values.keys().next()
    if (!oldest.done) {
      values.delete(oldest.value)
    }
  }
  for (const listener of cache.listeners) {
    listener()
  }
}

function subscribeTo<T>(cache: RevisionQueryCache<T>, listener: () => void): () => void {
  cache.listeners.add(listener)
  return () => {
    cache.listeners.delete(listener)
  }
}

/** A read's answer, and whether it is the answer for its key (kept for other tabs to reuse). */
export type RevisionQueryReply<T> = { value: T; reusable: boolean }

type Answer<T> = { key: string } & ({ status: 'ready'; value: T } | { status: 'failed' })

/**
 * `run`'s answer for `key`, read once per key; idle while `key` is null. The key must name
 * everything `run` reads, so that a tab with an answered key reuses it instead of asking again.
 * The tab keeps its own answer, so the shared cache dropping it doesn't leave the tab loading.
 */
export function useRevisionQuery<T>(
  cache: RevisionQueryCache<T>,
  key: string | null,
  run: () => Promise<RevisionQueryReply<T>>
): RevisionQueryState<T> {
  const [answer, setAnswer] = useState<Answer<T> | null>(null)
  const cached = useSyncExternalStore(
    (listener) => subscribeTo(cache, listener),
    () => (key === null ? undefined : cache.values.get(key))
  )
  const read = useEffectEvent(() => run())
  useEffect(() => {
    if (key === null) {
      return
    }
    let stale = false
    const known = cache.values.get(key)
    const reply = known === undefined ? read() : Promise.resolve({ value: known, reusable: false })
    reply.then(
      ({ value, reusable }) => {
        if (reusable) {
          remember(cache, key, value)
        }
        if (!stale) {
          setAnswer({ key, status: 'ready', value })
        }
      },
      (error: unknown) => {
        console.warn('[EditorRevisionNavigation] history read failed', error)
        if (!stale) {
          setAnswer({ key, status: 'failed' })
        }
      }
    )
    return () => {
      stale = true
    }
  }, [cache, key])
  if (key === null) {
    return { status: 'idle' }
  }
  const own = answer?.key === key ? answer : null
  if (own?.status === 'ready') {
    return { status: 'ready', value: own.value }
  }
  if (cached !== undefined) {
    return { status: 'ready', value: cached }
  }
  return { status: own ? 'failed' : 'loading' }
}
