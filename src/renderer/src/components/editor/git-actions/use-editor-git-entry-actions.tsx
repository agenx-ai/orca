import { useCallback, useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { useLatest } from '@/components/right-sidebar/source-control/scm/changes/use-latest'
import { useSourceControlEntryMutations } from '@/components/right-sidebar/source-control/commit/use-entry-mutations'
import { useSourceControlDiscardConfirmation } from '@/components/right-sidebar/source-control/commit/use-discard-confirmation'
import { SourceControlDiscardDialog } from '@/components/right-sidebar/source-control/commit/discard-dialog'
import { useScmHostReachable } from '@/components/right-sidebar/source-control/scm/repos/use-scm-repo-reachable'
import { readScmRepoStatus } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import type { SourceControlEntryGroups } from '../../../../../shared/source-control/listing/source-control-section-order'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { resolveDiffTabGitRoute, type EditorGitRoute } from './editor-git-entry-route'

const NO_GROUPS: SourceControlEntryGroups = { staged: [], unstaged: [], untracked: [] }
const noop = (): void => {}
const getAppStoreState = (): ReturnType<typeof useAppStore.getState> => useAppStore.getState()

export type EditorGitEntryActions = {
  /** Null while the repo's host is reachable; otherwise why writes are held. */
  blockedReason: string | null
  stage: (entry: GitStatusEntry) => void
  unstage: (entry: GitStatusEntry) => void
  requestDiscard: (entry: GitStatusEntry) => void
  dialog: React.JSX.Element
}

/**
 * Source Control's row Stage / Unstage / Discard (with its confirmation, failure toasts and
 * post-mutation status read) for a repo reached from an editor tab.
 */
export function useEditorGitEntryActions(route: EditorGitRoute | null): EditorGitEntryActions {
  const t = useTranslate()
  const reachable = useScmHostReachable(route?.target ?? null, route?.connectionId ?? null)
  const blockedReason = reachable
    ? null
    : t(
        'auto.components.right.sidebar.FolderRepoScm.hostDisconnected',
        'The host is disconnected. Reconnect to manage repositories.'
      )
  // The confirmation dialog runs after render; it must read the gate as of the click.
  const blockedRef = useLatest(blockedReason)
  const refresh = useCallback(async (): Promise<void> => {
    if (!route) {
      return
    }
    try {
      await readScmRepoStatus(
        {
          worktreeId: route.worktreeId,
          connectionId: route.connectionId,
          worktreePath: route.worktreePath,
          executionHostId: route.executionHostId,
          gitCopy: route.gitCopy
        },
        { admissionTier: 'interactive' }
      )
    } catch (error) {
      console.warn('[EditorGitActions] post-mutation git status refresh failed', error)
    }
  }, [route])
  const mutations = useSourceControlEntryMutations({
    activeRepoTarget: route?.target ?? null,
    activeWorktreeId: route?.worktreeId ?? null,
    worktreePath: route?.worktreePath ?? null,
    refreshActiveGitStatusAfterMutation: refresh,
    ownerConnectionId: route?.connectionId ?? null
  })
  const discard = useSourceControlDiscardConfirmation({
    activeRepoTarget: route?.target ?? null,
    activeWorktreeId: route?.worktreeId ?? null,
    worktreePath: route?.worktreePath ?? null,
    grouped: NO_GROUPS,
    isExecutingBulk: false,
    setIsExecutingBulk: noop,
    clearSelection: noop,
    discardMany: mutations.discardMany,
    discardSingle: mutations.discardSingle,
    refreshActiveGitStatusAfterMutation: refresh,
    ownerConnectionId: route?.connectionId ?? null
  })
  const { handleStage, handleUnstage } = mutations
  const { pendingDiscard, requestDiscardEntry, cancelPendingDiscard, confirmPendingDiscard } =
    discard
  const confirmDiscard = useCallback(() => {
    if (blockedRef.current !== null) {
      cancelPendingDiscard()
      return
    }
    confirmPendingDiscard()
  }, [blockedRef, cancelPendingDiscard, confirmPendingDiscard])
  const dialog = (
    <SourceControlDiscardDialog
      pendingDiscard={pendingDiscard}
      onCancel={cancelPendingDiscard}
      onConfirm={confirmDiscard}
    />
  )
  const actions = useMemo(
    () => ({
      stage: (entry: GitStatusEntry) => void handleStage(entry.path),
      unstage: (entry: GitStatusEntry) =>
        void handleUnstage(entry.path, entry.status === 'renamed' ? entry.oldPath : undefined),
      requestDiscard: requestDiscardEntry
    }),
    [handleStage, handleUnstage, requestDiscardEntry]
  )
  return { blockedReason, ...actions, dialog }
}

/** A diff tab's repo status rows and its row actions; `enabled` false resolves no repo. */
export function useDiffTabGitActions(
  file: OpenFile,
  enabled: boolean
): { entries: readonly GitStatusEntry[] | undefined; actions: EditorGitEntryActions } {
  const repos = useScmViewStore((s) => s.repos)
  // Recompute only when the tab or the listed repos change; ownership reads are not reactive.
  const route = useMemo(
    () => (enabled ? resolveDiffTabGitRoute(getAppStoreState(), file, repos) : null),
    [enabled, file, repos]
  )
  const entries = useAppStoreKey('gitStatusByWorktree', (gitStatusByWorktree) =>
    route ? gitStatusByWorktree[route.worktreeId] : undefined
  )
  const actions = useEditorGitEntryActions(route)
  return { entries, actions }
}
