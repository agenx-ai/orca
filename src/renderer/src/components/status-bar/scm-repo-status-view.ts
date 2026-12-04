import { resolveSourceControlPrimaryActionDecision } from '../../../../shared/source-control/decisions/source-control-primary-action-decision'
import type {
  GitConflictOperation,
  GitStatusEntry,
  GitUpstreamStatus
} from '../../../../shared/git/status/git-status-types'
import { shortBranchName } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-list'

/** Whether the repo has a remote to publish to; unknown when the host cannot list remotes. */
export type ScmRemotePresence = 'present' | 'absent' | 'unknown' | 'pending'

export type ScmStatusBarSync = {
  action: 'sync' | 'publish' | 'force_push'
  ahead: number
  behind: number
  upstreamName: string | undefined
  /** `N↓ M↑`, empty when level with the upstream or unpublished. */
  counts: string
  /** Why the action cannot run; Publish has no remote to push to. */
  blockedReason: 'no-remote' | null
}

export type ScmStatusBarView = {
  /** Branch name, or the short HEAD when detached; what the branch picker receives. */
  branch: string
  /** VS Code's `*` (working tree), `+` (index) and `!` (merge or rebase in progress). */
  markers: string
  detached: boolean
  operation: GitConflictOperation
  /** VS Code labels only a rebase next to the branch. */
  rebasing: boolean
  sync: ScmStatusBarSync | null
}

const UNBORN_HEAD = '(initial)'

const markerCache = new WeakMap<readonly GitStatusEntry[], string>()

/** `*` and `+` for a status read; cached per entries array so a store selector stays O(1). */
export function scmStatusEntryMarkers(entries: readonly GitStatusEntry[] | undefined): string {
  if (!entries) {
    return ''
  }
  const cached = markerCache.get(entries)
  if (cached !== undefined) {
    return cached
  }
  let workingTree = false
  let staged = false
  for (const entry of entries) {
    if (entry.conflictStatus === 'unresolved') {
      continue
    }
    if (entry.area === 'staged') {
      staged = true
    } else {
      workingTree = true
    }
  }
  const markers = (workingTree ? '*' : '') + (staged ? '+' : '')
  markerCache.set(entries, markers)
  return markers
}

/**
 * VS Code's head label suffix (repository.ts headLabel): the `*`/`+` entry markers, then `!` only
 * while a merge or rebase is in progress; cherry-pick and revert add none.
 */
export function scmHeadMarkers(entryMarkers: string, operation: GitConflictOperation): string {
  return entryMarkers + (operation === 'merge' || operation === 'rebase' ? '!' : '')
}

/** The upstream action the Source Control panel's primary button would take for a clean tree. */
function upstreamAction(
  upstream: GitUpstreamStatus,
  hasCurrentBranch: boolean
): ScmStatusBarSync['action'] | null {
  const decision = resolveSourceControlPrimaryActionDecision({
    stagedCount: 0,
    hasUnstagedChanges: false,
    hasStageableChanges: false,
    hasPartiallyStagedChanges: false,
    hasMessage: false,
    hasUnresolvedConflicts: false,
    isCommitting: false,
    isRemoteOperationActive: false,
    upstreamStatus: upstream,
    hasCurrentBranch
  })
  if (decision.kind === 'publish') {
    return 'publish'
  }
  if (decision.requiresForceWithLease) {
    return 'force_push'
  }
  return upstream.hasUpstream ? 'sync' : null
}

/** Null until the branch or HEAD is known. Before the first status read the catalog row answers. */
export function scmStatusBarView(input: {
  /** `refs/heads/<name>` as status reads report it; undefined = no status read yet; null = detached. */
  statusBranch: string | null | undefined
  statusHead: string | null
  /** The list's snapshot branch and the catalog HEAD of the same copy. */
  initialBranch: string | null
  catalogHead: string | null
  markers: string
  operation: GitConflictOperation
  /** This copy's upstream read; undefined while unknown. */
  upstream: GitUpstreamStatus | undefined
  remotes: ScmRemotePresence
}): ScmStatusBarView | null {
  const read = input.statusBranch !== undefined
  // Status reads report `refs/heads/<name>`; the label and the branch picker take the short name.
  const branchName = shortBranchName(read ? input.statusBranch : input.initialBranch)
  const head = (read ? input.statusHead : null) ?? input.catalogHead
  const detached = !branchName
  const branch = branchName || (head && head !== UNBORN_HEAD ? head.slice(0, 8) : null)
  if (!branch) {
    return null
  }
  const markers = scmHeadMarkers(input.markers, input.operation)
  const rebasing = input.operation === 'rebase'
  const { upstream } = input
  // A detached HEAD or an unread upstream offers nothing to sync.
  const action = detached || !read || !upstream ? null : upstreamAction(upstream, true)
  // Publishing needs a born branch; an absent remote still shows the action, disabled with a reason.
  const publishable = !!head && head !== UNBORN_HEAD
  if (!upstream || !action || (action === 'publish' && !publishable)) {
    return { branch, markers, detached, operation: input.operation, rebasing, sync: null }
  }
  const counts =
    action !== 'publish' && (upstream.behind > 0 || upstream.ahead > 0)
      ? `${upstream.behind}↓ ${upstream.ahead}↑`
      : ''
  return {
    branch,
    markers,
    detached,
    operation: input.operation,
    rebasing,
    sync: {
      action,
      ahead: upstream.ahead,
      behind: upstream.behind,
      upstreamName: upstream.upstreamName,
      counts,
      blockedReason: action === 'publish' && input.remotes === 'absent' ? 'no-remote' : null
    }
  }
}
