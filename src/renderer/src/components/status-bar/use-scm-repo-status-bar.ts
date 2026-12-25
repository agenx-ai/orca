import { useCallback, useEffect, useState } from 'react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { AppState } from '@/store/types'
import { GIT_GRAPH_REFRESH_EVENT } from '@/lib/source-control/graph/git-graph-refresh-event'
import {
  resolveWorktreeGitCopy,
  worktreeCopyPushTarget,
  type WorktreeGitCopy
} from '@/lib/workspace/ownership/worktree-git-copy'
import { listRuntimeGitRemotes } from '@/runtime/source-control/git/runtime-git-remote-client'
import { copyOwnsStatusSlot } from '@/components/right-sidebar/source-control/branches/workspace-branch-switch-status'
import { useRuntimeTargetCapability } from '@/components/right-sidebar/source-control/folder/use-runtime-target-capability'
import {
  clearLandedBranchSwitchError,
  getWorktreeOperationStore
} from '@/components/right-sidebar/source-control/panel/worktree-operation-store'
import { useTaskFolderMemberReviewFor } from '@/components/right-sidebar/source-control/panel/task-folder-member-review-context'
import { selectScmPanelVisible } from '@/components/right-sidebar/source-control/scm/repos/scm-panel-visibility'
import { readScmRepoStatus } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import { useScmRepoReachable } from '@/components/right-sidebar/source-control/scm/repos/use-scm-repo-reachable'
import type { RemoteOpKind } from '@/components/right-sidebar/source-control/review/source-control-primary-action-types'
import { isFolderNestedGitSelector } from '../../../../shared/folder-workspaces/folder-nested-git'
import type { GitPushTarget } from '../../../../shared/worktree/types'
import { GIT_REMOTES_RUNTIME_CAPABILITY } from '../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  scmStatusBarView,
  scmStatusEntryMarkers,
  type ScmRemotePresence,
  type ScmStatusBarView
} from './scm-repo-status-view'
import { subscribeUnchangedGitStatusReads } from '@/store/slices/editor/git/unchanged-git-status-reads'

// Fetch refreshes refs without moving the branch; it neither spins nor reads as syncing.
const SYNC_BUSY_KINDS: ReadonlySet<RemoteOpKind> = new Set<RemoteOpKind>([
  'sync',
  'push',
  'force_push',
  'pull',
  'fast_forward',
  'publish'
])

/** The one copy whose transport, connection and push target a write uses. */
function scmRepoGitCopy(state: AppState, repo: ScmRepo): WorktreeGitCopy | null {
  if (repo.scope?.gitCopy) {
    return repo.scope.gitCopy
  }
  if (isFolderNestedGitSelector(repo.worktreeId)) {
    return repo.target
      ? {
          worktreeId: repo.worktreeId,
          hostId: repo.executionHostId,
          connectionId: repo.connectionId ?? undefined,
          transport: repo.target
        }
      : null
  }
  return resolveWorktreeGitCopy(state, repo.worktreeId, repo.executionHostId)
}

function scmRepoPushTarget(
  state: AppState,
  repo: ScmRepo,
  copy: WorktreeGitCopy
): GitPushTarget | undefined {
  return isFolderNestedGitSelector(repo.worktreeId)
    ? repo.scope?.worktree.pushTarget
    : worktreeCopyPushTarget(state, repo.worktreeId, copy.hostId)
}

/** Status slots are keyed by id; a twin's slot must not stand in for this copy's state. */
function ownsStatusSlot(state: AppState, repo: ScmRepo): boolean {
  return (
    isFolderNestedGitSelector(repo.worktreeId) ||
    copyOwnsStatusSlot(state, repo.worktreeId, repo.executionHostId)
  )
}

/** Writes from the status bar; an open panel's scheduler already rereads them. */
function refreshAfterWrite(repo: ScmRepo, copy: WorktreeGitCopy, refreshGraph: boolean): void {
  if (refreshGraph) {
    window.dispatchEvent(new CustomEvent(GIT_GRAPH_REFRESH_EVENT, { detail: repo.worktreeId }))
  }
  const state = useAppStore.getState()
  if (selectScmPanelVisible(state)) {
    return
  }
  const pushTarget = scmRepoPushTarget(state, repo, copy)
  void readScmRepoStatus(
    {
      worktreeId: repo.worktreeId,
      worktreePath: repo.worktreePath,
      executionHostId: repo.executionHostId,
      gitCopy: copy,
      ...(pushTarget ? { pushTarget } : {})
    },
    { admissionTier: 'interactive' }
  ).catch((error: unknown) => console.warn('[ScmStatusBar] status refresh failed', error))
}

/**
 * Bumps whenever a status read lands for this worktree, changed or unchanged. An absent remote list
 * must re-read after one: `git remote add` writes no ref or entry that the status bar otherwise sees.
 */
function useStatusReadRevision(worktreeId: string, enabled: boolean): number {
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!enabled) {
      return
    }
    const bump = (readWorktreeId: string): void => {
      if (readWorktreeId === worktreeId) {
        setRevision((current) => current + 1)
      }
    }
    const unsubscribeUnchanged = subscribeUnchangedGitStatusReads(bump)
    const unsubscribeStore = useAppStore.subscribe((state, previous) => {
      if (
        state.gitStatusByWorktree[worktreeId] !== previous.gitStatusByWorktree[worktreeId] ||
        state.gitStatusHeadByWorktree[worktreeId] !== previous.gitStatusHeadByWorktree[worktreeId]
      ) {
        setRevision((current) => current + 1)
      }
    })
    return () => {
      unsubscribeUnchanged()
      unsubscribeStore()
    }
  }, [enabled, worktreeId])
  return revision
}

/** Lists remotes only while Publish is the candidate action; older hosts cannot answer. */
function useRemotePresence(
  repo: ScmRepo,
  needed: boolean,
  head: string | null,
  statusRevision: number
): ScmRemotePresence {
  const supported = useRuntimeTargetCapability(
    needed ? repo.target : null,
    GIT_REMOTES_RUNTIME_CAPABILITY
  )
  const [listed, setListed] = useState<{
    baseKey: string
    presence: ScmRemotePresence
    revision: number
  } | null>(null)
  // HEAD in the base key: a commit is the usual moment a remote was just added. Only an absent
  // list retries on a status refresh; a present list keeps its result and reads no more.
  const baseKey = `${repo.key}\0${head ?? ''}`
  const readRevision =
    listed?.baseKey === baseKey && listed.presence !== 'absent' ? listed.revision : statusRevision
  useEffect(() => {
    if (!needed || supported !== true) {
      return
    }
    const copy = scmRepoGitCopy(useAppStore.getState(), repo)
    if (!copy) {
      return
    }
    let stale = false
    void listRuntimeGitRemotes({ target: copy.transport, worktreeId: repo.worktreeId }).then(
      (remotes) => {
        if (!stale) {
          setListed({
            baseKey,
            presence: remotes.length > 0 ? 'present' : 'absent',
            revision: readRevision
          })
        }
      },
      () => {
        if (!stale) {
          setListed({ baseKey, presence: 'unknown', revision: readRevision })
        }
      }
    )
    return () => {
      stale = true
    }
  }, [baseKey, needed, readRevision, repo, supported])
  if (supported === false) {
    return 'unknown'
  }
  // A re-read keeps the last result for this repo and HEAD; only a new base key is pending.
  return listed?.baseKey === baseKey ? listed.presence : 'pending'
}

export type ScmRepoStatusBarModel = {
  view: ScmStatusBarView | null
  reachable: boolean
  /** Catalog repo for branch discovery; null leaves the branch read-only. */
  repoId: string | null
  /** The copy resolves to a transport, so a write reaches this checkout and no twin. */
  canWrite: boolean
  /** In-flight sync-like operation on this repo; fetch is excluded. */
  busyKind: RemoteOpKind | null
  runSync: () => void
  onBranchLanded: () => void
}

/** Live state and writes for the status bar's branch and sync items of one repository. */
export function useScmRepoStatusBar(repo: ScmRepo): ScmRepoStatusBarModel {
  const id = repo.worktreeId
  const owns = useAppStore((state) => ownsStatusSlot(state, repo))
  // undefined = no status read yet; null = detached.
  const statusBranch = useAppStoreKey('gitStatusBranchByWorktree', (gitStatusBranchByWorktree) =>
    owns && Object.hasOwn(gitStatusBranchByWorktree, id) ? gitStatusBranchByWorktree[id] : undefined
  )
  const statusHead = useAppStoreKey('gitStatusHeadByWorktree', (gitStatusHeadByWorktree) =>
    owns ? (gitStatusHeadByWorktree[id] ?? null) : null
  )
  const markers = useAppStoreKey('gitStatusByWorktree', (gitStatusByWorktree) =>
    owns ? scmStatusEntryMarkers(gitStatusByWorktree[id]) : ''
  )
  const operation = useAppStoreKey(
    'gitConflictOperationByWorktree',
    (gitConflictOperationByWorktree) =>
      owns ? (gitConflictOperationByWorktree[id] ?? 'unknown') : 'unknown'
  )
  const upstream = useAppStoreKey('remoteStatusesByWorktree', (remoteStatusesByWorktree) =>
    owns ? remoteStatusesByWorktree[id] : undefined
  )
  const catalogHead = useAppStore((state) =>
    repo.scope
      ? repo.scope.worktree.head || null
      : state.getKnownWorktreeById(id, repo.executionHostId)?.head || null
  )
  const catalogRepoId = useAppStore((state) =>
    repo.scope ? null : (state.getKnownWorktreeById(id, repo.executionHostId)?.repoId ?? null)
  )
  const canWrite = useAppStore((state) => scmRepoGitCopy(state, repo) !== null)
  const busyKind = useAppStoreKey(
    'remoteOperations',
    (remoteOperations) =>
      remoteOperations.find(
        (operation) => operation.worktreeId === id && SYNC_BUSY_KINDS.has(operation.kind)
      )?.kind ?? null
  )
  const reachable = useScmRepoReachable(repo)
  const needsRemotes =
    typeof statusBranch === 'string' && upstream !== undefined && !upstream.hasUpstream
  const statusRevision = useStatusReadRevision(id, owns && needsRemotes)
  const remotes = useRemotePresence(repo, needsRemotes, statusHead, statusRevision)
  const view = scmStatusBarView({
    statusBranch,
    statusHead,
    initialBranch: repo.initialBranch,
    catalogHead,
    markers,
    operation,
    upstream,
    remotes
  })

  const memberReview = useTaskFolderMemberReviewFor(repo.worktreePath)
  const runSync = useCallback(() => {
    if (repo.rootVerified === false) {
      return
    }
    const state = useAppStore.getState()
    const copy = scmRepoGitCopy(state, repo)
    const action = view?.sync?.action
    if (!copy || !action || view?.sync?.blockedReason) {
      return
    }
    const pushTarget = scmRepoPushTarget(state, repo, copy)
    const options = { runtimeTarget: copy.transport }
    // Store actions own the failure toast.
    const write =
      action === 'sync'
        ? state.syncBranch(id, repo.worktreePath, copy.connectionId, pushTarget, {
            ...options,
            ...(memberReview
              ? { reviewedPush: () => memberReview.refreshAndPush({ pushTarget }) }
              : {})
          })
        : state.pushBranch(
            id,
            repo.worktreePath,
            action === 'publish',
            copy.connectionId,
            pushTarget,
            {
              ...options,
              ...(action === 'force_push' ? { forceWithLease: true } : {}),
              ...(memberReview
                ? {
                    reviewedPush: () =>
                      memberReview.push({
                        pushTarget,
                        forceWithLease: action === 'force_push',
                        setUpstream: action === 'publish'
                      })
                  }
                : {})
            }
          )
    void write.then(
      () => refreshAfterWrite(repo, copy, true),
      () => {}
    )
  }, [id, memberReview, repo, view?.sync?.action, view?.sync?.blockedReason])

  const onBranchLanded = useCallback(() => {
    clearLandedBranchSwitchError(getWorktreeOperationStore(id, repo.executionHostId, undefined))
    const copy = scmRepoGitCopy(useAppStore.getState(), repo)
    if (copy) {
      refreshAfterWrite(repo, copy, false)
    }
  }, [id, repo])

  return {
    view,
    reachable,
    repoId: repo.scope?.repo.id ?? catalogRepoId,
    canWrite,
    busyKind,
    runSync,
    onBranchLanded
  }
}
