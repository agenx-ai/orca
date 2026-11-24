import { useEffect, useRef } from 'react'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { fetchRuntimeGit } from '@/runtime/source-control/git/runtime-git-sync-client'
import { getRuntimeGitRefs } from '@/runtime/source-control/git/runtime-git-status-client'
import {
  fetchRuntimeGitRemote,
  listRuntimeGitRemotes
} from '@/runtime/source-control/git/runtime-git-remote-client'
import type { FolderNestedRepoScopeEntry } from './folder-nested-repo-scope'
import { invalidateFolderRepoRefs } from './folder-repo-refs-invalidation'

type RefsContext = Parameters<typeof getRuntimeGitRefs>[0]

/** Every head, remote and tag with its commit; null when unreadable, so the fetch still counts. */
export async function readFolderRepoRefsDigest(context: RefsContext): Promise<string | null> {
  try {
    const refs = await getRuntimeGitRefs(context)
    return refs
      .map((ref) => `${ref.id}\0${ref.revision ?? ''}`)
      .sort()
      .join('\n')
  } catch {
    return null
  }
}

/** A fetch that brought nothing leaves every ref in place; only a moved ref reloads branches and history. */
async function refsDigestMoved(context: RefsContext, before: string | null): Promise<boolean> {
  const after = await readFolderRepoRefsDigest(context)
  return before === null || after === null || before !== after
}

/**
 * Background fetch for scanned folder repos on the git.autofetchPeriod cadence.
 * The first fetch waits a full period, matching VS Code's autofetch timer.
 * `onOwnerRefsMoved` handles entries whose scope is a catalog worktree, which publish no refs invalidation.
 */
export function useFolderRepoAutofetch(
  entries: readonly FolderNestedRepoScopeEntry[],
  autofetch: boolean | 'all',
  autofetchPeriod: number,
  onOwnerRefsMoved?: (worktreeId: string) => void
): void {
  const entriesRef = useRef(entries)
  const onOwnerRefsMovedRef = useRef(onOwnerRefsMoved)
  useEffect(() => {
    entriesRef.current = entries
    onOwnerRefsMovedRef.current = onOwnerRefsMoved
  })

  const hasEntries = entries.length > 0
  useEffect(() => {
    if (autofetch === false || !hasEntries) {
      return
    }
    let cancelled = false
    let running = false
    const refsMoved = (worktreeId: string): void => {
      if (!invalidateFolderRepoRefs(worktreeId)) {
        onOwnerRefsMovedRef.current?.(worktreeId)
      }
    }
    const tick = (): void => {
      if (running) {
        return
      }
      running = true
      void (async () => {
        try {
          for (const entry of entriesRef.current) {
            if (cancelled) {
              return
            }
            const { scope } = entry
            const gitCopy = scope.gitCopy
            if (!gitCopy) {
              continue
            }
            const context = {
              target: gitCopy.transport,
              worktreeId: scope.worktreeId,
              worktreePath: scope.worktree.path,
              ...(scope.repo.connectionId ? { connectionId: scope.repo.connectionId } : {})
            }
            if (autofetch === 'all') {
              let remotes: Awaited<ReturnType<typeof listRuntimeGitRemotes>>
              try {
                remotes = await listRuntimeGitRemotes(context)
              } catch {
                continue
              }
              const before = await readFolderRepoRefsDigest(context)
              let fetched = false
              for (const remote of remotes) {
                if (cancelled) {
                  return
                }
                try {
                  await fetchRuntimeGitRemote(context, remote.name)
                  fetched = true
                } catch {
                  // One unreachable remote must not skip the remaining remotes or repos.
                }
              }
              if (fetched && (await refsDigestMoved(context, before))) {
                refsMoved(scope.worktreeId)
              }
            } else {
              const before = await readFolderRepoRefsDigest(context)
              try {
                await fetchRuntimeGit(context)
              } catch {
                // Offline or no upstream: keep the previous refs and retry next period.
                continue
              }
              if (await refsDigestMoved(context, before)) {
                refsMoved(scope.worktreeId)
              }
            }
          }
        } finally {
          running = false
        }
      })()
    }
    const stop = installWindowVisibilityInterval({
      run: tick,
      // Autofetch measures from mount, not from whenever the window becomes visible.
      runOnVisible: () => {},
      intervalMs: autofetchPeriod * 1000,
      slowWhileUnfocused: true
    })
    return () => {
      cancelled = true
      stop()
    }
    // entries is current through entriesRef; only its emptiness restarts the timer.
  }, [autofetch, autofetchPeriod, hasEntries])
}
