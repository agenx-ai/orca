import type { ScmLaneRead } from './scm-read-lanes'

// Repos (by transport identity) that had a read, failed ones included, so passes that only fill
// gaps do not retry them. Module state: a remounted panel must not reread them either.
const attemptedReads = new Set<string>()

export function scmReadAttempted(identity: string): boolean {
  return attemptedReads.has(identity)
}

/** Settles a started read for ScmReadLanes; failures are logged and still count as attempted. */
export function trackScmRead(
  work: Promise<void>,
  identity: string,
  signal: AbortSignal
): ScmLaneRead {
  const done = work.then(
    () => {
      if (!signal.aborted) {
        attemptedReads.add(identity)
      }
    },
    (error: unknown) => {
      if (!signal.aborted) {
        attemptedReads.add(identity)
        console.warn('[scm] status refresh failed', error)
      }
    }
  )
  return { done, aborted: () => signal.aborted }
}
