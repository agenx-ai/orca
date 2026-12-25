import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GitHistoryItemRef } from '../../../../../../../shared/git/history/git-history-types'
import {
  claimFolderBranchCurrentExpansion,
  readFolderBranchCache,
  writeFolderBranchExpanded,
  type FolderBranchCacheKey
} from '../../folder/folder-branch-cache'
import { useFolderRepoBranches } from '../../folder/use-folder-repo-branches'
import { useSourceControlScope } from '../../panel/worktree-scope'
import { useScmPaneCollapsed } from '../panes/scm-pane-collapsed'
import type { ScmRepo } from '../repos/scm-repo-types'
import { scmRepoGitContext, scmRepoRouteKey, useScmRepoRefsSignature } from './scm-view-repo-git'
import { useScmViewWriteRevision } from './use-scm-view-write'

/**
 * Local and remote branches of one repository with their commit pages, for the Branches and
 * Worktrees views (local branches) or the Remotes view (remote branches). Reads pause while the
 * pane is collapsed; the pane's Refresh reloads from scratch, moved refs reload behind the shown
 * pages. Expanded branches and their pages persist per repository and view; in Branches each branch
 * starts expanded the first time it is current.
 */
export function useScmViewBranches(
  repo: ScmRepo,
  refreshRevision: number,
  view: 'branches' | 'remotes' | 'worktrees'
) {
  const collapsed = useScmPaneCollapsed()
  const scope = useSourceControlScope()
  const routeKey = scmRepoRouteKey(repo)
  // Repo objects are rebuilt with every list change; the route key says when the context moved.
  const [routed, setRouted] = useState(() => ({
    routeKey,
    context: repo.target ? scmRepoGitContext(repo) : null
  }))
  let context = routed.context
  if (routed.routeKey !== routeKey) {
    context = repo.target ? scmRepoGitContext(repo) : null
    setRouted({ routeKey, context })
  }
  const placement = useMemo(
    () => ({
      placementWorkspaceId: scope?.placementWorkspaceId,
      executionHostId: scope?.executionHostId,
      runtimeEnvironmentId: scope?.runtimeOwnerEnvironmentId
    }),
    [scope?.executionHostId, scope?.placementWorkspaceId, scope?.runtimeOwnerEnvironmentId]
  )
  const [failed, setFailed] = useState(false)
  // Views-pane and Repositories writes (switch, fetch, remote add/remove) reload behind the shown pages.
  const viewWrites = useScmViewWriteRevision(repo.worktreeId)
  const refs = useScmRepoRefsSignature(repo, failed)
  const worktreeId = repo.worktreeId
  const cacheKey = useMemo<FolderBranchCacheKey>(
    () => ({ repoKey: repo.key, worktreeId, view }),
    [repo.key, view, worktreeId]
  )
  const branches = useFolderRepoBranches({
    context,
    cacheKey,
    placement,
    enabled: !collapsed,
    refsSignature: `${refs}\0${viewWrites}`
  })
  const nowFailed = branches.state.status === 'error'
  if (nowFailed !== failed) {
    setFailed(nowFailed)
  }

  const { refresh, loadCommits } = branches
  const shownRefresh = useRef(refreshRevision)
  useEffect(() => {
    if (shownRefresh.current !== refreshRevision) {
      shownRefresh.current = refreshRevision
      refresh()
    }
  }, [refresh, refreshRevision])

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(readFolderBranchCache(cacheKey)?.expanded ?? [])
  )
  useEffect(() => {
    writeFolderBranchExpanded(cacheKey, expanded)
  }, [cacheKey, expanded])

  const data = branches.state.status === 'ready' ? branches.state.data : null
  const currentId = data?.currentId ?? null
  useEffect(() => {
    // GitLens opens the Branches view on the current branch's commits.
    if (
      view === 'branches' &&
      currentId &&
      claimFolderBranchCurrentExpansion(cacheKey, currentId)
    ) {
      setExpanded((prev) => new Set(prev).add(currentId))
    }
  }, [cacheKey, currentId, view])
  useEffect(() => {
    if (!data || collapsed) {
      return
    }
    const shown = view === 'remotes' ? data.remote : data.local
    for (const id of expanded) {
      const branch = shown.find((ref) => ref.id === id)
      if (branch) {
        loadCommits(branch)
      }
    }
  }, [collapsed, data, expanded, loadCommits, view])

  /** Also keys other expandable rows of the view (Worktrees keys its rows by path). */
  const toggleExpanded = useCallback((id: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) {
        next.add(id)
      }
      return next
    })
  }, [])
  const toggleBranch = useCallback(
    (branch: GitHistoryItemRef): void => toggleExpanded(branch.id),
    [toggleExpanded]
  )

  return { ...branches, data, context, expanded, toggleBranch, toggleExpanded }
}

export type ScmViewBranches = ReturnType<typeof useScmViewBranches>
