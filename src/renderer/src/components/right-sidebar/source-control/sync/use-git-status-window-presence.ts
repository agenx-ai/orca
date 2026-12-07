import { useEffect, useRef } from 'react'
import { isWindowVisible } from '@/lib/window-activity/window-visibility-interval'
import type { GitStatusRefreshScheduler } from './git-status-refresh-scheduler'
import type { WorktreeGitSshStatus } from './use-worktree-git-ssh-status'

/** Pause the status scheduler while hidden, catch up on reveal, and re-time it on window focus. */
export function useGitStatusWindowPresence(
  schedulerRef: { readonly current: GitStatusRefreshScheduler | null },
  canFetch: boolean,
  pollScope: string | null,
  { key, status, probe }: WorktreeGitSshStatus,
  autorefresh = true
): void {
  const initiallyRead = useRef<GitStatusRefreshScheduler | null>(null)
  const previousSsh = useRef({ key, status, canProbe: false })
  useEffect(() => {
    const previous = previousSsh.current
    const regained =
      key !== null &&
      key === previous.key &&
      previous.status !== undefined &&
      previous.status !== 'connected' &&
      status === 'connected'
    const canProbe = probe && canFetch
    const firstProbe = canProbe && (key !== previous.key || !previous.canProbe)
    previousSsh.current = { key, status, canProbe }
    const reconcile = (catchUp: boolean): void => {
      const scheduler = schedulerRef.current
      if (!scheduler) {
        return
      }
      if (!canFetch || !isWindowVisible()) {
        scheduler.pause()
        return
      }
      if (pollScope) {
        initiallyRead.current = scheduler
        scheduler.resumeSafety()
        return
      }
      scheduler.suspendSafety()
      if (catchUp || (!autorefresh && initiallyRead.current !== scheduler)) {
        initiallyRead.current = scheduler
        scheduler.refreshNow()
      }
    }
    reconcile(regained || firstProbe)
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
      return
    }
    const handleVisibilityChange = (): void => reconcile(autorefresh && isWindowVisible())
    // Unfocused cadence is slower; refocus pulls deferred/overdue refreshes back to the focused cadence.
    const handleWindowFocus = (): void => {
      if (canFetch && isWindowVisible()) {
        schedulerRef.current?.retime()
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('focus', handleWindowFocus)
    const stopResume = window.api?.ui?.onSystemResumed?.(() => {
      if (autorefresh && canFetch && isWindowVisible()) {
        schedulerRef.current?.refreshNow()
      }
    })
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('focus', handleWindowFocus)
      stopResume?.()
    }
  }, [schedulerRef, canFetch, pollScope, key, status, probe, autorefresh])
}
