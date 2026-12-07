import { useEffect, useRef } from 'react'
import {
  installWindowVisibilityInterval,
  isWindowVisible
} from '@/lib/window-activity/window-visibility-interval'
import { fetchRuntimeGit } from '@/runtime/source-control/git/runtime-git-sync-client'
import { getRuntimeGitRefs } from '@/runtime/source-control/git/runtime-git-status-client'
import {
  fetchRuntimeGitRemote,
  listRuntimeGitRemotes
} from '@/runtime/source-control/git/runtime-git-remote-client'
import type { SourceControlScope } from '../panel/worktree-scope'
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

export type FolderRepoAutofetchEntry = {
  scope: SourceControlScope
  autofetch: true | 'all'
  autofetchPeriod: number
}

async function autofetchFolderRepo(
  { scope, autofetch }: FolderRepoAutofetchEntry,
  canFetch: () => boolean,
  started: () => void
): Promise<boolean> {
  const gitCopy = scope.gitCopy
  if (!gitCopy) {
    return false
  }
  const context = {
    target: gitCopy.transport,
    worktreeId: scope.worktreeId,
    worktreePath: scope.worktree.path,
    ...(scope.repo.connectionId ? { connectionId: scope.repo.connectionId } : {})
  }
  if (autofetch === 'all') {
    const remotes = await listRuntimeGitRemotes(context).catch(() => null)
    if (!remotes || !canFetch()) {
      return false
    }
    const before = await readFolderRepoRefsDigest(context)
    let startedFetch = false
    let fetched = false
    for (const remote of remotes) {
      if (!canFetch()) {
        break
      }
      if (!startedFetch) {
        startedFetch = true
        started()
      }
      try {
        await fetchRuntimeGitRemote(context, remote.name)
        fetched = true
      } catch {
        // One unreachable remote must not skip the remaining remotes or repos.
      }
    }
    return fetched && (await refsDigestMoved(context, before))
  }
  const before = await readFolderRepoRefsDigest(context)
  if (!canFetch()) {
    return false
  }
  started()
  try {
    await fetchRuntimeGit(context)
  } catch {
    // Offline or no upstream: keep the previous refs and retry next period.
    return false
  }
  return refsDigestMoved(context, before)
}

function createAutofetchSchedule() {
  let entries = new Map<string, { entry: FolderRepoAutofetchEntry; nextFetchAt: number }>()
  let onOwnerRefsMoved: ((worktreeId: string) => void) | undefined
  const timers = new Map<number, () => void>()
  const due = new Set<number>()
  let runningPeriod: number | null = null

  const drain = (): void => {
    if (runningPeriod !== null) {
      return
    }
    if (!isWindowVisible()) {
      due.clear()
      return
    }
    const period = due.values().next().value
    if (period === undefined) {
      return
    }
    due.delete(period)
    runningPeriod = period
    const timer = timers.get(period)
    void (async () => {
      for (const worktreeId of entries.keys()) {
        const current = entries.get(worktreeId)
        if (
          !current ||
          current.entry.autofetchPeriod !== period ||
          current.nextFetchAt > Date.now()
        ) {
          continue
        }
        const { entry } = current
        const canFetch = (): boolean => {
          const latest = entries.get(worktreeId)
          return (
            isWindowVisible() &&
            timers.get(period) === timer &&
            latest?.entry.autofetchPeriod === period &&
            latest.entry.autofetch === entry.autofetch
          )
        }
        const started = (): void => {
          const latest = entries.get(worktreeId)
          if (latest) {
            latest.nextFetchAt = Date.now() + period * 1000
          }
        }
        if (canFetch() && (await autofetchFolderRepo(current.entry, canFetch, started))) {
          if (!invalidateFolderRepoRefs(worktreeId)) {
            onOwnerRefsMoved?.(worktreeId)
          }
        }
      }
    })().finally(() => {
      runningPeriod = null
      drain()
    })
  }

  return {
    update(next: readonly FolderRepoAutofetchEntry[], onRefsMoved?: (worktreeId: string) => void) {
      const now = Date.now()
      entries = new Map(
        next.map((entry) => {
          const previous = entries.get(entry.scope.worktreeId)
          const nextFetchAt =
            previous?.entry.autofetchPeriod === entry.autofetchPeriod
              ? previous.nextFetchAt
              : now + entry.autofetchPeriod * 1000
          return [entry.scope.worktreeId, { entry, nextFetchAt }]
        })
      )
      onOwnerRefsMoved = onRefsMoved
      const periods = new Set(next.map((entry) => entry.autofetchPeriod))
      for (const [period, stop] of timers) {
        if (!periods.has(period)) {
          stop()
          timers.delete(period)
          due.delete(period)
        }
      }
      for (const period of periods) {
        if (!timers.has(period)) {
          timers.set(
            period,
            installWindowVisibilityInterval({
              run: () => {
                if (runningPeriod !== period) {
                  due.add(period)
                  drain()
                }
              },
              // Wait a full period before the first fetch and after visibility resumes.
              runOnVisible: () => {},
              intervalMs: period * 1000,
              slowWhileUnfocused: true
            })
          )
        }
      }
    },
    stop() {
      for (const stop of timers.values()) {
        stop()
      }
      timers.clear()
      due.clear()
    }
  }
}

/** Repositories share timers by period, but due periods also share one serial fetch lane. */
export function useFolderRepoAutofetch(
  entries: readonly FolderRepoAutofetchEntry[],
  onOwnerRefsMoved?: (worktreeId: string) => void
): void {
  const scheduleRef = useRef<ReturnType<typeof createAutofetchSchedule> | null>(null)
  useEffect(() => {
    const schedule = createAutofetchSchedule()
    scheduleRef.current = schedule
    return () => schedule.stop()
  }, [])
  useEffect(() => {
    scheduleRef.current?.update(entries, onOwnerRefsMoved)
  }, [entries, onOwnerRefsMoved])
}
