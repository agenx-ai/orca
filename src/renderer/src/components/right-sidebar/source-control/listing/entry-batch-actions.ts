import { createContext, useCallback, useContext, useMemo } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { joinPath } from '@/lib/path'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { workingFileOwner } from '@/components/editor/panel/editor-working-file-owner'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import type { DiscardAllArea } from '../../../../../../shared/source-control/listing/source-control-discard-all-sequence'
import { GIT_BLAME_REVISION_RUNTIME_CAPABILITY } from '../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'
import { useRuntimeTargetCapability } from '../folder/use-runtime-target-capability'
import {
  sourceControlConnectionId,
  sourceControlScopeRuntimeEnvironmentId,
  useSourceControlScope
} from '../panel/worktree-scope'
import { requireGitOwnerTarget } from '../sync/worktree-git-owner-target'
import { readGitCommandFailureMessage } from '../commit/git-command-failure-message'
import { appendRepoGitignore } from './gitignore-append'

/** What a Changes file row's context menu applies to the selection it belongs to (VS Code's resource menu). */
export type SourceControlEntryBatchActions = {
  selectedEntries: readonly GitStatusEntry[]
  /** Paths Git reports missing from the working tree; menus filter each locked target against it. */
  workingTreeAbsentPaths?: ReadonlySet<string>
  stageEntries: (entries: readonly GitStatusEntry[]) => Promise<void>
  unstageEntries: (entries: readonly GitStatusEntry[]) => Promise<void>
  requestDiscardPaths: (area: DiscardAllArea, paths: readonly string[]) => void
  /** Null without a HEAD commit. */
  openAtHead: ((entries: readonly GitStatusEntry[]) => void) | null
  /** Why the host cannot read a file at a revision; null when it can. */
  openAtHeadBlocked: string | null
  addToGitignore: (entries: readonly GitStatusEntry[]) => void
}

const SourceControlEntryBatchActionsContext = createContext<SourceControlEntryBatchActions | null>(
  null
)

export const SourceControlEntryBatchActionsProvider = SourceControlEntryBatchActionsContext.Provider

export function useSourceControlEntryBatchActions(): SourceControlEntryBatchActions | null {
  return useContext(SourceControlEntryBatchActionsContext)
}

/**
 * The path the entry had at HEAD; null when HEAD has no such file, and for a file inside a
 * submodule, whose HEAD is the submodule's own and not this repo's.
 */
export function entryHeadPath(entry: GitStatusEntry): string | null {
  if (
    entry.submodule ||
    entry.submoduleRoot ||
    entry.status === 'untracked' ||
    entry.status === 'added' ||
    entry.status === 'copied'
  ) {
    return null
  }
  return entry.status === 'renamed' && entry.oldPath ? entry.oldPath : entry.path
}

/** Untracked files this repo's .gitignore can list; a submodule's files belong to its own. */
export function canIgnoreStatusEntry(entry: GitStatusEntry): boolean {
  return entry.area === 'untracked' && !entry.submoduleRoot
}

export function useSourceControlEntryBatchActionsValue({
  selectedEntries,
  workingTreeAbsentPaths,
  stageEntries,
  unstageEntries,
  requestDiscardPaths,
  activeRepoTarget,
  activeWorktreeId,
  worktreePath,
  head,
  refreshActiveGitStatusAfterMutation
}: {
  selectedEntries: readonly GitStatusEntry[]
  workingTreeAbsentPaths?: ReadonlySet<string>
  stageEntries: (entries: readonly GitStatusEntry[]) => Promise<void>
  unstageEntries: (entries: readonly GitStatusEntry[]) => Promise<void>
  requestDiscardPaths: (area: DiscardAllArea, paths: readonly string[]) => void
  activeRepoTarget: RuntimeClientTarget | null
  activeWorktreeId: string | null
  worktreePath: string | null
  head: string | null
  refreshActiveGitStatusAfterMutation: () => Promise<void>
}): SourceControlEntryBatchActions {
  const t = useTranslate()
  const scope = useSourceControlScope()
  const revisionReads = useRuntimeTargetCapability(
    activeRepoTarget,
    GIT_BLAME_REVISION_RUNTIME_CAPABILITY
  )
  const environmentId =
    activeRepoTarget?.kind === 'environment' ? activeRepoTarget.environmentId : null
  const hostName = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    environmentId
      ? (runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name ?? null)
      : null
  )
  const gitContext = useCallback((): RuntimeGitContext | null => {
    if (!activeWorktreeId || !worktreePath || !activeRepoTarget) {
      return null
    }
    return {
      target: requireGitOwnerTarget(activeRepoTarget),
      worktreeId: activeWorktreeId,
      worktreePath,
      connectionId: sourceControlConnectionId(scope, activeWorktreeId)
    }
  }, [activeRepoTarget, activeWorktreeId, scope, worktreePath])

  const headOid = head && head !== '(initial)' ? head : null
  const openAtHeadBlocked =
    revisionReads === false
      ? t('sourceControl.views.writeUpgrade', 'Update Orca on {{host}} to use this action.', {
          host: hostName ?? environmentId ?? ''
        })
      : null
  const openAtHead = useCallback(
    (entries: readonly GitStatusEntry[]): void => {
      const git = gitContext()
      if (!git || !headOid || !activeWorktreeId) {
        return
      }
      for (const entry of entries) {
        const path = entryHeadPath(entry)
        if (!path) {
          continue
        }
        const owner = workingFileOwner({ worktreeId: activeWorktreeId, relativePath: path })
        useAppStore
          .getState()
          .openFileRevision(
            owner.worktreeId,
            joinPath(git.worktreePath, path),
            owner.relativePath,
            { oid: headOid, path, git },
            detectLanguage(path),
            {
              placementWorkspaceId: scope?.placementWorkspaceId,
              executionHostId: scope?.executionHostId,
              runtimeEnvironmentId: sourceControlScopeRuntimeEnvironmentId(scope)
            }
          )
      }
    },
    [activeWorktreeId, gitContext, headOid, scope]
  )

  const addToGitignore = useCallback(
    (entries: readonly GitStatusEntry[]): void => {
      const git = gitContext()
      const paths = entries.filter(canIgnoreStatusEntry).map((entry) => entry.path)
      if (!git || paths.length === 0) {
        return
      }
      void appendRepoGitignore(git, paths)
        .then(() => refreshActiveGitStatusAfterMutation())
        .catch((error: unknown) => {
          console.warn('[SourceControl] add to .gitignore failed', error)
          toast.error(
            translate('sourceControl.changes.addToGitignoreFailed', 'Could not add to .gitignore'),
            { description: readGitCommandFailureMessage(error) }
          )
        })
    },
    [gitContext, refreshActiveGitStatusAfterMutation]
  )

  return useMemo(
    () => ({
      selectedEntries,
      workingTreeAbsentPaths,
      stageEntries,
      unstageEntries,
      requestDiscardPaths,
      openAtHead: headOid ? openAtHead : null,
      openAtHeadBlocked,
      addToGitignore
    }),
    [
      selectedEntries,
      workingTreeAbsentPaths,
      stageEntries,
      unstageEntries,
      requestDiscardPaths,
      headOid,
      openAtHead,
      openAtHeadBlocked,
      addToGitignore
    ]
  )
}
