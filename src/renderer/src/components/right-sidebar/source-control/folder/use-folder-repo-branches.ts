import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { GitHistoryItemRef } from '../../../../../../shared/git/history/git-history-types'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { getRuntimeGitRefs } from '@/runtime/source-control/git/runtime-git-status-client'
import { getRuntimeGitBranchCompare } from '@/runtime/source-control/git/runtime-git-diff-client'
import { getRuntimeGitUpstreamStatus } from '@/runtime/source-control/git/runtime-git-sync-client'
import {
  listRuntimeGitBranches,
  switchRuntimeGitBranch
} from '@/runtime/source-control/git/runtime-git-branch-client'
import { useAppStore } from '@/store/index'
import { translate } from '@/i18n/i18n'
import {
  buildFolderRepoBranchData,
  type FolderBranchCommitsState,
  type FolderRepoBranchesState
} from './folder-repo-branch-data'
import type { FolderBranchCacheKey } from './folder-branch-cache'
import { branchErrorMessage, useFolderRepoBranchCommits } from './use-folder-repo-branch-commits'
import { useFolderRepoRefsRevision } from './folder-repo-refs-invalidation'

/** Where compare tabs open: the folder section's owner or the view's Source Control scope. */
export type FolderBranchComparePlacement = {
  placementWorkspaceId?: string
  executionHostId?: ExecutionHostId
  runtimeEnvironmentId?: string
}

/** Branch list and per-branch commits for one repo; nested selectors only reach Git through RPC. */
export function useFolderRepoBranches(args: {
  context: RuntimeGitContext | null
  /** Where this view's commit pages are cached across remounts. */
  cacheKey: FolderBranchCacheKey | null
  placement?: FolderBranchComparePlacement
  /** False while the repo group is collapsed, so branches load only when shown. */
  enabled?: boolean
  /** Moves when refs moved and shown pages should reload; defaults to the nested refs revision. */
  refsSignature?: string
}): {
  state: FolderRepoBranchesState
  commits: Record<string, FolderBranchCommitsState>
  loadCommits: (branch: GitHistoryItemRef) => void
  loadMore: (branch: GitHistoryItemRef) => void
  refresh: () => void
  /**
   * Switches and toasts the outcome; the caller refreshes the repository after. `blocked` runs
   * first, while the row shows busy, and a reason it resolves is toasted instead of switching.
   */
  checkout: (branch: GitHistoryItemRef, blocked?: () => Promise<string | null>) => Promise<void>
  checkoutBranchId: string | null
  compare: (branch: GitHistoryItemRef, baseRef: string) => Promise<void>
  compareRefs: (baseRef: string, headRef: string) => Promise<void>
  comparingBranchId: string | null
  comparingRefs: boolean
} {
  const { context, placement } = args
  const worktreeId = context?.worktreeId ?? null
  const worktreePath = context?.worktreePath ?? null
  const enabled = args.enabled ?? true
  const [state, setState] = useState<FolderRepoBranchesState>({ status: 'idle' })
  const { commits, loadCommits, loadMore, settleInFlight, clearCommits, reloadLoadedCommits } =
    useFolderRepoBranchCommits({ cacheKey: args.cacheKey, context })
  const [refreshRevision, setRefreshRevision] = useState(0)
  const [checkoutBranchId, setCheckoutBranchId] = useState<string | null>(null)
  const [comparingBranchId, setComparingBranchId] = useState<string | null>(null)
  const [comparingRefs, setComparingRefs] = useState(false)
  const generation = useRef(0)
  const shownRefresh = useRef(refreshRevision)
  const nestedRefsRevision = useFolderRepoRefsRevision(worktreeId)
  const refsRevision = args.refsSignature ?? String(nestedRefsRevision)
  const loadedRefs = useRef<{ worktreeId: string | null; refsRevision: string } | null>(null)

  useEffect(() => {
    if (!enabled) {
      return
    }
    const request = ++generation.current
    // Invalidated refs reload behind the shown branches and pages; other reloads start from a skeleton.
    const loaded = loadedRefs.current
    const background =
      loaded !== null && loaded.worktreeId === worktreeId && loaded.refsRevision !== refsRevision
    // Pages restored from the cache may predate refs that moved while unmounted (a fetch keeps HEAD).
    const restored = loaded === null
    loadedRefs.current = { worktreeId, refsRevision }
    settleInFlight()
    if (!context) {
      setState({ status: 'idle' })
      return
    }
    if (!background) {
      setState({ status: 'loading' })
    }
    const wakeWslDistro = shownRefresh.current !== refreshRevision
    shownRefresh.current = refreshRevision
    const read = async () => {
      const localBranches = listRuntimeGitBranches(context, wakeWslDistro)
      if (wakeWslDistro) {
        // Only this read may start a stopped distro; the others are refused until it runs.
        await localBranches
      }
      return Promise.all([
        getRuntimeGitRefs(context, 'refs/remotes/'),
        localBranches,
        getRuntimeGitUpstreamStatus(context).catch(() => null)
      ])
    }
    void read()
      .then(([refs, localBranches, upstream]) => {
        if (generation.current !== request) {
          return
        }
        setState({
          status: 'ready',
          data: buildFolderRepoBranchData(
            refs,
            localBranches,
            upstream?.hasUpstream ? upstream.upstreamName?.trim() || null : null
          )
        })
        if (background || restored) {
          reloadLoadedCommits()
        }
      })
      .catch((error: unknown) => {
        if (generation.current !== request) {
          return
        }
        setState({
          status: 'error',
          error: branchErrorMessage(error, 'Failed to load branches')
        })
      })
  }, [
    context,
    enabled,
    refreshRevision,
    refsRevision,
    reloadLoadedCommits,
    settleInFlight,
    worktreeId
  ])

  const refresh = useCallback((): void => {
    clearCommits()
    setRefreshRevision((revision) => revision + 1)
  }, [clearCommits])

  const checkout = useCallback(
    async (branch: GitHistoryItemRef, blocked?: () => Promise<string | null>): Promise<void> => {
      if (!context || !worktreeId) {
        return
      }
      setCheckoutBranchId(branch.id)
      try {
        const reason = blocked ? await blocked() : null
        if (reason) {
          toast.error(reason)
        } else {
          const result = await switchRuntimeGitBranch(context, {
            kind: 'local',
            name: branch.name
          })
          if (result.warning) {
            toast.warning(result.warning, { duration: 15000 })
          } else {
            toast.success(
              translate(
                'auto.components.right.sidebar.FolderRepoScm.checkedOutBranch',
                'Checked out {{branch}}',
                { branch: result.branch }
              )
            )
          }
        }
      } catch (error) {
        toast.error(branchErrorMessage(error, 'Failed to check out branch'))
      }
      // No `finally`: React Compiler cannot lower it, and the catch above swallows every error.
      setCheckoutBranchId(null)
    },
    [context, worktreeId]
  )

  const openCompare = useCallback(
    async (baseRef: string, headRef: string): Promise<void> => {
      if (!context || !worktreeId || !worktreePath) {
        return
      }
      const result = await getRuntimeGitBranchCompare(context, baseRef, 'interactive', headRef)
      if (result.summary.status !== 'ready') {
        throw new Error(result.summary.errorMessage ?? 'Could not compare branches')
      }
      // Open from this result's own entries; the shared Changes compare state keeps its own base.
      useAppStore.getState().openBranchAllDiffs(
        worktreeId,
        worktreePath,
        result.summary,
        undefined,
        {
          placementWorkspaceId: placement?.placementWorkspaceId,
          executionHostId: placement?.executionHostId,
          runtimeEnvironmentId: placement?.runtimeEnvironmentId
        },
        result.entries
      )
    },
    [context, placement, worktreeId, worktreePath]
  )

  const compare = useCallback(
    async (branch: GitHistoryItemRef, baseRef: string): Promise<void> => {
      setComparingBranchId(branch.id)
      try {
        await openCompare(baseRef, branch.id)
      } catch (error) {
        toast.error(branchErrorMessage(error, 'Failed to compare branches'))
      }
      setComparingBranchId(null)
    },
    [openCompare]
  )

  const compareRefs = useCallback(
    async (baseRef: string, headRef: string): Promise<void> => {
      setComparingRefs(true)
      try {
        await openCompare(baseRef, headRef)
      } catch (error) {
        toast.error(branchErrorMessage(error, 'Failed to compare branches'))
      }
      setComparingRefs(false)
    },
    [openCompare]
  )

  return {
    state,
    commits,
    loadCommits,
    loadMore,
    refresh,
    checkout,
    checkoutBranchId,
    compare,
    compareRefs,
    comparingBranchId,
    comparingRefs
  }
}
