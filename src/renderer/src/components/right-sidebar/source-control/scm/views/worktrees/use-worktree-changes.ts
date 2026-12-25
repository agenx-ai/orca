import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { AppState } from '@/store/types'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { getRuntimeGitStatus } from '@/runtime/source-control/git/runtime-git-status-client'
import { isFolderNestedGitSelector } from '../../../../../../../../shared/folder-workspaces/folder-nested-git'
import { isGitHistoryCommitId } from '../../../../../../../../shared/git/history/git-history-revisions'
import type { GitStatusResult } from '../../../../../../../../shared/git/status/git-status-types'
import { copyOwnsStatusSlot } from '../../../branches/workspace-branch-switch-status'
import { useTrustedStatusSlot } from '../../../branches/use-workspace-copy-status'
import { readScmRepoStatus } from '../../repos/scm-repo-status-read'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { scmRepoStatusTarget } from '../../repos/use-scm-status-refresh'
import { useScmViewRepoRead } from '../use-scm-view-repo-read'
import type { WorktreeChanges } from './worktree-uncommitted-node'
import { worktreeUncommittedFiles } from './worktree-rows'

/**
 * How a row opens and how its own Git reads reach it. A repository of this workspace (or the
 * view's own) keeps its status in the store; another worktree is read on its host when expanded.
 */
export type WorktreeRowLink = {
  open: (() => void) | null
  /** Routes the worktree's status and diffs; null when no selector reaches it. */
  statusRepo: ScmRepo | null
  /** The store keeps its status; a copy that does not own the id's slots still reads its own. */
  inStore: boolean
  /** Read status even while collapsed so rows outside the workspace show dirty state instead of `?`. */
  readWhenCollapsed?: boolean
  /** Shown on external rows when the paired host is reachable and lacks linked-worktree reads. */
  changesUpgradeReason?: string | null
}

async function readWorktreeStatus(context: RuntimeGitContext): Promise<GitStatusResult> {
  const status = await getRuntimeGitStatus(context)
  // Empty entries next to a read error do not mean a clean worktree.
  if (status.readError) {
    throw new Error(status.readError)
  }
  return status
}

/** Status slots are keyed by id alone; a same-id copy on another host must not read or write them. */
function ownsStatusSlot(state: AppState, repo: ScmRepo): boolean {
  return (
    isFolderNestedGitSelector(repo.worktreeId) ||
    copyOwnsStatusSlot(state, repo.worktreeId, repo.executionHostId)
  )
}

function fullHeadOid(head: string | null | undefined): string | null {
  // `(initial)` and other placeholders name no commit a diff could read.
  return head && isGitHistoryCommitId(head) ? head : null
}

type StoreReadFailure = { key: string; error: string }

/** The row's uncommitted changes and whether it has any (null: unknown). */
export function useWorktreeChanges(
  link: WorktreeRowLink,
  expanded: boolean,
  fallback: ScmRepo,
  refreshRevision: number
): { changes: WorktreeChanges | null; dirty: boolean | null; retry: () => void } {
  const t = useTranslate()
  const { statusRepo } = link
  const id = statusRepo?.worktreeId ?? ''
  const owner = useAppStore((state) => statusRepo !== null && ownsStatusSlot(state, statusRepo))
  const trusted = useTrustedStatusSlot(id, owner)
  // Another host's copy of the id, or slots still holding it, leave this copy to its own read.
  const inStore = link.inStore && trusted
  const stored = useAppStoreKey('gitStatusByWorktree', (gitStatusByWorktree) =>
    inStore && Object.hasOwn(gitStatusByWorktree, id) ? gitStatusByWorktree[id] : null
  )
  const storedHead = useAppStoreKey('gitStatusHeadByWorktree', (gitStatusHeadByWorktree) =>
    inStore ? (gitStatusHeadByWorktree[id] ?? null) : null
  )
  const storedError = useAppStoreKey(
    'gitStatusReadErrorByWorktree',
    (gitStatusReadErrorByWorktree) => (inStore ? (gitStatusReadErrorByWorktree[id] ?? null) : null)
  )
  const [storeFailure, setStoreFailure] = useState<StoreReadFailure | null>(null)
  // Another worktree's status is read again on each expand: nothing here watches it change.
  const [opened, setOpened] = useState({ expanded, count: 0 })
  if (opened.expanded !== expanded) {
    setOpened({ expanded, count: opened.count + (expanded ? 1 : 0) })
  }
  const [retries, setRetries] = useState(0)
  const read = useScmViewRepoRead(
    statusRepo ?? fallback,
    refreshRevision,
    readWorktreeStatus,
    t('sourceControl.views.worktrees.statusFailed', 'Failed to read uncommitted changes'),
    `${opened.count}\0${retries}`,
    // A copy that would have used the store reads at once, so its row still knows its changes.
    statusRepo !== null && !inStore && (expanded || link.inStore || link.readWhenCollapsed === true)
  )
  const latest = useRef(statusRepo)
  useEffect(() => {
    latest.current = statusRepo
  })
  const rereadStore = useCallback((): void => {
    const target = latest.current
    if (!target) {
      return
    }
    setStoreFailure(null)
    void readScmRepoStatus(scmRepoStatusTarget(target), {
      admissionTier: 'interactive',
      // The user can select the twin while this read is in flight.
      shouldApply: () => ownsStatusSlot(useAppStore.getState(), target)
    }).catch((error: unknown) =>
      setStoreFailure({
        key: target.key,
        error:
          error instanceof Error && error.message
            ? error.message
            : t('sourceControl.views.worktrees.statusFailed', 'Failed to read uncommitted changes')
      })
    )
  }, [t])
  // The views pane's Refresh also rereads the statuses the store keeps.
  const shownRefresh = useRef(refreshRevision)
  useEffect(() => {
    if (shownRefresh.current === refreshRevision) {
      return
    }
    shownRefresh.current = refreshRevision
    if (inStore) {
      rereadStore()
    }
  }, [inStore, refreshRevision, rereadStore])

  // A reread keeps the last listing until it settles, so the node does not blink.
  const fresh = !inStore && !read.error ? read.data : null
  const storedFiles = useMemo(() => (stored ? worktreeUncommittedFiles(stored) : null), [stored])
  const freshFiles = useMemo(
    () => (fresh ? worktreeUncommittedFiles(fresh.entries) : null),
    [fresh]
  )
  const storeError =
    storedError ??
    (storeFailure && storeFailure.key === statusRepo?.key ? storeFailure.error : null)
  let changes: WorktreeChanges | null = null
  if (statusRepo && inStore && storeError) {
    changes = { status: 'error', error: storeError }
  } else if (statusRepo && inStore && storedFiles) {
    changes = { status: 'ready', files: storedFiles, headOid: fullHeadOid(storedHead) }
  } else if (statusRepo && !inStore && read.error) {
    changes = { status: 'error', error: read.error }
  } else if (statusRepo && freshFiles && fresh) {
    changes = { status: 'ready', files: freshFiles, headOid: fullHeadOid(fresh.head) }
  }
  const files = inStore ? storedFiles : freshFiles
  return {
    changes,
    dirty: files ? files.length > 0 : null,
    retry: inStore ? rereadStore : () => setRetries((count) => count + 1)
  }
}
