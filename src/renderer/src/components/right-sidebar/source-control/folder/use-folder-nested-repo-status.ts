import { useCallback, useEffect, useRef } from 'react'
import {
  installWindowVisibilityInterval,
  isWindowVisible
} from '@/lib/window-activity/window-visibility-interval'
import type { SourceControlScope } from '../panel/worktree-scope'
import { readScmRepoStatus } from '../scm/repos/scm-repo-status-read'
import { useFolderRepoRefsRevision } from './folder-repo-refs-invalidation'

const STATUS_POLL_MS = 15_000

/**
 * Folder sections have no catalog worktree, so the ordinary observer cannot resolve their owner.
 * Poll only the selected nested repo, then let the existing Source Control tree read its status.
 */
export function useFolderNestedRepoStatus(
  owner: SourceControlScope | null,
  autorefresh = true
): (signal?: AbortSignal) => Promise<void> {
  const gitCopy = owner?.gitCopy
  const worktreeId = owner?.worktreeId
  const worktreePath = owner?.worktree.path

  const refresh = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (!gitCopy || !worktreeId || !worktreePath) {
        return
      }
      await readScmRepoStatus(
        { worktreeId, worktreePath, executionHostId: gitCopy.hostId ?? 'local', gitCopy },
        { admissionTier: 'status', ...(signal ? { signal } : {}) }
      )
    },
    [gitCopy, worktreeId, worktreePath]
  )

  useEffect(() => {
    if (!gitCopy || !worktreeId) {
      return
    }
    const controller = new AbortController()
    const refreshNow = (): void => {
      void refresh(controller.signal).catch((error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('[folder-source-control] status refresh failed', error)
        }
      })
    }
    // A hidden window still gets the post-selection read; only recurring polls wait for visibility.
    if (!autorefresh || !isWindowVisible()) {
      refreshNow()
    }
    const stop = autorefresh
      ? installWindowVisibilityInterval({ run: refreshNow, intervalMs: STATUS_POLL_MS })
      : null
    return () => {
      controller.abort()
      stop?.()
    }
  }, [autorefresh, gitCopy, refresh, worktreeId])

  // Single follow-up for invalidated refs: fetch moves upstream refs without touching the worktree.
  const refsRevision = useFolderRepoRefsRevision(worktreeId ?? null)
  const seenRefs = useRef({ worktreeId, refsRevision })
  useEffect(() => {
    const seen = seenRefs.current
    seenRefs.current = { worktreeId, refsRevision }
    if (seen.worktreeId !== worktreeId || seen.refsRevision === refsRevision) {
      return
    }
    void refresh().catch((error: unknown) => {
      console.warn('[folder-source-control] status refresh failed', error)
    })
  }, [refresh, refsRevision, worktreeId])

  return refresh
}
