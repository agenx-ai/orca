import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { GitHistoryItemRef } from '../../../../../../shared/git/history/git-history-types'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { getRuntimeGitHistory } from '@/runtime/source-control/git/runtime-git-status-client'
import { useAppStore } from '@/store/index'
import {
  FOLDER_BRANCH_COMMIT_LIMIT,
  type FolderBranchCommitsState
} from './folder-repo-branch-data'
import {
  clearFolderBranchCommits,
  readFolderBranchCache,
  writeFolderBranchCommits,
  type FolderBranchCacheKey
} from './folder-branch-cache'

// git.history accepts at most 200 commits per page.
const MAX_RELOAD_LIMIT = 200

export function branchErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

/**
 * Per-branch commit pages for one repo view, cached across remounts until HEAD, a refs
 * invalidation or a refresh moves; restored pages reload once the branch list loads.
 */
export function useFolderRepoBranchCommits(args: {
  cacheKey: FolderBranchCacheKey | null
  context: RuntimeGitContext | null
}): {
  commits: Record<string, FolderBranchCommitsState>
  loadCommits: (branch: GitHistoryItemRef) => void
  loadMore: (branch: GitHistoryItemRef) => void
  settleInFlight: () => void
  clearCommits: () => void
  reloadLoadedCommits: () => void
} {
  const { cacheKey, context } = args
  const [commits, setCommits] = useState<Record<string, FolderBranchCommitsState>>(() => {
    if (!cacheKey) {
      return {}
    }
    const cached = readFolderBranchCache(cacheKey)
    if (!cached) {
      return {}
    }
    const head = useAppStore.getState().gitStatusHeadByWorktree[cacheKey.worktreeId] ?? null
    if (cached.headOid !== null && head !== null && cached.headOid !== head) {
      // A checkout happened while this repo's panel was unmounted; its pages are stale.
      clearFolderBranchCommits(cacheKey)
      return {}
    }
    return cached.commits
  })
  const generation = useRef(0)
  const commitsRef = useRef(commits)

  useEffect(() => {
    commitsRef.current = commits
    if (cacheKey) {
      writeFolderBranchCommits(
        cacheKey,
        commits,
        useAppStore.getState().gitStatusHeadByWorktree[cacheKey.worktreeId] ?? null
      )
    }
  }, [cacheKey, commits])

  /** A new branch generation cancels in-flight reads; settled pages stay but drop their load-more flag. */
  const settleInFlight = useCallback((): void => {
    generation.current += 1
    setCommits((prev) => {
      const next: Record<string, FolderBranchCommitsState> = {}
      let changed = false
      for (const [branchId, entry] of Object.entries(prev)) {
        if (entry.status === 'loading') {
          changed = true
          continue
        }
        next[branchId] =
          entry.status === 'ready' && entry.loadingMore
            ? { status: 'ready', result: entry.result }
            : entry
        if (entry.status === 'ready' && entry.loadingMore === true) {
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [])

  const clearCommits = useCallback((): void => {
    generation.current += 1
    if (cacheKey) {
      clearFolderBranchCommits(cacheKey)
    }
    setCommits({})
  }, [cacheKey])

  /**
   * Refetch shown pages in place after refs moved; the old pages stay until each answer lands.
   * Folded branches show nothing, so their stale pages are dropped and reopen at the first page.
   */
  const reloadLoadedCommits = useCallback((): void => {
    if (!context || !cacheKey) {
      return
    }
    const request = generation.current
    const expanded = readFolderBranchCache(cacheKey)?.expanded ?? new Set<string>()
    const folded = Object.keys(commitsRef.current).filter((branchId) => !expanded.has(branchId))
    if (folded.length > 0) {
      setCommits((prev) => {
        const next = { ...prev }
        for (const branchId of folded) {
          delete next[branchId]
        }
        return next
      })
    }
    for (const [branchId, entry] of Object.entries(commitsRef.current)) {
      if (entry.status !== 'ready' || !expanded.has(branchId)) {
        continue
      }
      void getRuntimeGitHistory(context, {
        refs: [branchId],
        limit: Math.min(
          MAX_RELOAD_LIMIT,
          Math.max(FOLDER_BRANCH_COMMIT_LIMIT, entry.result.items.length)
        )
      })
        .then((result) => {
          if (generation.current === request) {
            setCommits((prev) => ({ ...prev, [branchId]: { status: 'ready', result } }))
          }
        })
        .catch(() => {
          // Keep the shown page; the next invalidation or Refresh retries.
        })
    }
  }, [cacheKey, context])

  /** Fresh first page: the only way to recover after the host refuses a stale history token. */
  const requestFirstPage = useCallback(
    (branch: GitHistoryItemRef): void => {
      if (!context) {
        return
      }
      const request = generation.current
      setCommits((prev) => ({ ...prev, [branch.id]: { status: 'loading' } }))
      void getRuntimeGitHistory(context, {
        refs: [branch.id],
        limit: FOLDER_BRANCH_COMMIT_LIMIT
      })
        .then((result) => {
          if (generation.current !== request) {
            return
          }
          setCommits((prev) => ({ ...prev, [branch.id]: { status: 'ready', result } }))
        })
        .catch((error: unknown) => {
          if (generation.current !== request) {
            return
          }
          setCommits((prev) => ({
            ...prev,
            [branch.id]: {
              status: 'error',
              error: branchErrorMessage(error, 'Failed to load commits')
            }
          }))
        })
    },
    [context]
  )

  const loadCommits = useCallback(
    (branch: GitHistoryItemRef): void => {
      if (!context || commits[branch.id]) {
        return
      }
      requestFirstPage(branch)
    },
    [commits, context, requestFirstPage]
  )

  const loadMore = useCallback(
    (branch: GitHistoryItemRef): void => {
      const current = commits[branch.id]
      if (
        !context ||
        !current ||
        current.status !== 'ready' ||
        !current.result.hasMore ||
        current.loadingMore
      ) {
        return
      }
      const request = generation.current
      setCommits((prev) => ({
        ...prev,
        [branch.id]: { status: 'ready', result: current.result, loadingMore: true }
      }))
      void getRuntimeGitHistory(context, {
        refs: [branch.id],
        limit: FOLDER_BRANCH_COMMIT_LIMIT,
        skip: current.result.items.length,
        ...(current.result.historyToken ? { historyToken: current.result.historyToken } : {})
      })
        .then((result) => {
          if (generation.current !== request) {
            return
          }
          // The host restarted the walk; refetch from the first page instead of keeping empty items.
          if (result.historyChanged) {
            requestFirstPage(branch)
            return
          }
          setCommits((prev) => {
            const latest = prev[branch.id]
            if (!latest || latest.status !== 'ready') {
              return prev
            }
            const seen = new Set(latest.result.items.map((item) => item.id))
            const items = [
              ...latest.result.items,
              ...result.items.filter((item) => !seen.has(item.id))
            ]
            return { ...prev, [branch.id]: { status: 'ready', result: { ...result, items } } }
          })
        })
        .catch((error: unknown) => {
          if (generation.current !== request) {
            return
          }
          setCommits((prev) => {
            const latest = prev[branch.id]
            if (!latest || latest.status !== 'ready') {
              return prev
            }
            return { ...prev, [branch.id]: { status: 'ready', result: latest.result } }
          })
          toast.error(branchErrorMessage(error, 'Failed to load commits'))
        })
    },
    [commits, context, requestFirstPage]
  )

  return { commits, loadCommits, loadMore, settleInFlight, clearCommits, reloadLoadedCommits }
}
