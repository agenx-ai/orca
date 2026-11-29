import { useCallback, useEffect, useMemo, useRef } from 'react'
import { requireGitOwnerTarget } from './worktree-git-owner-target'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { getRuntimeGitCommitCompare } from '@/runtime/source-control/git/runtime-git-diff-client'
import { getRuntimeGitRemoteCommitUrl } from '@/runtime/source-control/git/runtime-git-working-tree-client'
import { sourceControlConnectionId, useSourceControlScope } from '../panel/worktree-scope'
import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'
import { explainCommitWithDefaultAgent } from './explain-commit-with-default-agent'
import { translate } from '@/i18n/i18n'
import type { GitHistoryItem } from '../../../../../../shared/git/history/git-history-types'
import type {
  GitBranchChangeEntry,
  GitCommitCompareResult
} from '../../../../../../shared/git/diff/git-diff-compare-types'
import {
  shouldOpenSourceControlRowAsPreview,
  type SourceControlRowOpenEvent
} from '../listing/split-open'
import type { GitHistoryCommitAction } from './git-history-commit-context-menu'
import { openWorkspaceBrowserTab } from '@/lib/browser/workspace/workspace-browser-tab-open'

const EMPTY_BRANCH_CHANGE_ENTRIES: GitBranchChangeEntry[] = []

type GitHistoryCommitActions = {
  loadCommitFiles: (item: GitHistoryItem) => Promise<GitBranchChangeEntry[]>
  openHistoryCommitDiff: (item: GitHistoryItem) => Promise<void>
  openCommitFile: (
    item: GitHistoryItem,
    entry: GitBranchChangeEntry,
    event?: SourceControlRowOpenEvent
  ) => void
  handleCommitAction: (action: GitHistoryCommitAction, item: GitHistoryItem) => void
}

export function useGitHistoryCommitActions({
  activeWorktreeId,
  worktreePath,
  activeRepoTarget,
  ownerConnectionId,
  resolveSplitTargetGroupId,
  placementWorkspaceId: placementWorkspaceIdOverride,
  runtimeEnvironmentId: runtimeEnvironmentIdOverride,
  executionHostId: executionHostIdOverride
}: {
  activeWorktreeId: string | null | undefined
  worktreePath: string | null
  activeRepoTarget: RuntimeClientTarget | null
  ownerConnectionId?: string | null
  resolveSplitTargetGroupId: (event?: SourceControlRowOpenEvent) => string | undefined
  /** Hosts outside a source-control scope (the Git graph tab) carry placement themselves. */
  placementWorkspaceId?: string | null
  runtimeEnvironmentId?: string | null
  executionHostId?: ExecutionHostId | null
}): GitHistoryCommitActions {
  const scope = useSourceControlScope()
  const executionHostId = executionHostIdOverride ?? scope?.executionHostId
  const placementWorkspaceId = placementWorkspaceIdOverride ?? scope?.placementWorkspaceId
  const runtimeEnvironmentId = runtimeEnvironmentIdOverride ?? scope?.runtimeOwnerEnvironmentId

  // Share in-flight and completed compares across hover, expansion and diff opening.
  const commitCompareCacheRef = useRef(
    new Map<string, GitCommitCompareResult | Promise<GitCommitCompareResult>>()
  )
  const targetKey =
    activeRepoTarget?.kind === 'environment'
      ? activeRepoTarget.environmentId
      : activeRepoTarget?.kind

  useEffect(() => {
    commitCompareCacheRef.current = new Map()
  }, [activeWorktreeId, worktreePath, executionHostId, ownerConnectionId, targetKey])

  const loadCommitCompare = useCallback(
    async (item: GitHistoryItem): Promise<GitCommitCompareResult | undefined> => {
      if (!activeWorktreeId || !worktreePath) {
        return undefined
      }
      const cache = commitCompareCacheRef.current
      const cached = cache.get(item.id)
      if (cached) {
        return cached
      }
      const connectionId = sourceControlConnectionId(scope, activeWorktreeId, ownerConnectionId)
      const request = getRuntimeGitCommitCompare(
        {
          // Compare on the repo owner, which may differ from the focused host.
          target: requireGitOwnerTarget(activeRepoTarget),
          worktreeId: activeWorktreeId,
          worktreePath,
          connectionId
        },
        item.id
      )
        .then((result) => {
          if (result.summary.status !== 'ready') {
            throw new Error(
              result.summary.errorMessage ??
                translate(
                  'auto.components.right.sidebar.SourceControl.8a5ba6a988',
                  'Failed to load commit diff'
                )
            )
          }
          cache.set(item.id, result)
          return result
        })
        .catch((error: unknown) => {
          cache.delete(item.id)
          throw error
        })
      cache.set(item.id, request)
      return request
    },
    [activeRepoTarget, activeWorktreeId, scope, worktreePath, ownerConnectionId]
  )
  const loadCommitFiles = useCallback(
    async (item: GitHistoryItem): Promise<GitBranchChangeEntry[]> =>
      (await loadCommitCompare(item))?.entries ?? EMPTY_BRANCH_CHANGE_ENTRIES,
    [loadCommitCompare]
  )

  const openHistoryCommitDiff = useCallback(
    async (item: GitHistoryItem): Promise<void> => {
      if (!activeWorktreeId || !worktreePath) {
        return
      }
      try {
        const compare = await loadCommitCompare(item)
        if (!compare) {
          return
        }
        useAppStore
          .getState()
          .openCommitAllDiffs(
            activeWorktreeId,
            worktreePath,
            compare.summary,
            compare.entries,
            item.subject,
            item.message,
            { placementWorkspaceId, runtimeEnvironmentId, executionHostId }
          )
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : translate(
                'auto.components.right.sidebar.SourceControl.8a5ba6a988',
                'Failed to load commit diff'
              )
        )
      }
    },
    [
      activeWorktreeId,
      loadCommitCompare,
      placementWorkspaceId,
      executionHostId,
      runtimeEnvironmentId,
      worktreePath
    ]
  )

  const openCommitFile = useCallback(
    (
      item: GitHistoryItem,
      entry: GitBranchChangeEntry,
      event?: SourceControlRowOpenEvent
    ): void => {
      if (!activeWorktreeId || !worktreePath) {
        return
      }
      const cached = commitCompareCacheRef.current.get(item.id)
      if (!cached || cached instanceof Promise) {
        return
      }
      const targetGroupId = resolveSplitTargetGroupId(event)
      useAppStore.getState().openCommitDiff(
        activeWorktreeId,
        worktreePath,
        entry,
        {
          commitOid: cached.summary.commitOid,
          parentOid: cached.summary.parentOid,
          compareRef: cached.summary.compareRef,
          baseRef: cached.summary.baseRef,
          subject: item.subject,
          message: item.message
        },
        detectLanguage(entry.path),
        {
          targetGroupId,
          placementWorkspaceId,
          executionHostId,
          runtimeEnvironmentId,
          preview: shouldOpenSourceControlRowAsPreview(event, targetGroupId)
        }
      )
    },
    [
      activeWorktreeId,
      placementWorkspaceId,
      executionHostId,
      resolveSplitTargetGroupId,
      runtimeEnvironmentId,
      worktreePath
    ]
  )

  const copyCommitText = useCallback(async (text: string, label: string): Promise<void> => {
    try {
      await window.api.ui.writeClipboardText(text)
      toast.success(
        translate('auto.components.right.sidebar.SourceControl.bf5082de46', '{{value0}} copied', {
          value0: label
        })
      )
    } catch {
      toast.error(
        translate(
          'auto.components.right.sidebar.SourceControl.c06193ef57',
          'Failed to copy {{value0}}',
          { value0: label.toLowerCase() }
        )
      )
    }
  }, [])

  const handleCommitAction = useCallback(
    (action: GitHistoryCommitAction, item: GitHistoryItem): void => {
      if (action === 'open-remote' || action === 'copy-remote-url') {
        if (!activeWorktreeId || !worktreePath) {
          return
        }
        // Resolve the real origin in main; renderer origin identity is unreliable.
        void getRuntimeGitRemoteCommitUrl(
          {
            target: requireGitOwnerTarget(activeRepoTarget),
            worktreeId: activeWorktreeId,
            worktreePath,
            connectionId: sourceControlConnectionId(scope, activeWorktreeId, ownerConnectionId)
          },
          { sha: item.id }
        )
          .then(async (url) => {
            if (!url) {
              toast.error(
                translate(
                  'auto.components.right.sidebar.SourceControl.04a5d7239b',
                  'This repository has no supported web remote'
                )
              )
              return
            }
            if (action === 'copy-remote-url') {
              return copyCommitText(
                url,
                translate('sourceControl.views.inlineActions.remoteCommitUrl', 'Remote commit URL')
              )
            }
            return openWorkspaceBrowserTab({
              workspaceId: activeWorktreeId,
              url,
              intent: { kind: 'url' }
            })
          })
          .catch(() => {
            toast.error(
              action === 'copy-remote-url'
                ? translate(
                    'sourceControl.views.inlineActions.copyRemoteFailed',
                    'Failed to copy the remote commit URL.'
                  )
                : translate(
                    'auto.components.right.sidebar.SourceControl.15b6e834ac',
                    'Failed to open commit in browser'
                  )
            )
          })
        return
      }
      if (action === 'copy-hash') {
        void copyCommitText(
          item.id,
          translate('auto.components.right.sidebar.SourceControl.d172a4f068', 'Commit hash')
        )
        return
      }
      if (action === 'copy-message') {
        void copyCommitText(
          item.message || item.subject,
          translate('auto.components.right.sidebar.SourceControl.e283b50179', 'Commit message')
        )
        return
      }
      if (action !== 'explain') {
        return
      }
      if (!activeWorktreeId) {
        return
      }
      void explainCommitWithDefaultAgent(activeWorktreeId, item)
    },
    [activeRepoTarget, activeWorktreeId, copyCommitText, scope, worktreePath, ownerConnectionId]
  )

  return useMemo(
    () => ({ loadCommitFiles, openHistoryCommitDiff, openCommitFile, handleCommitAction }),
    [loadCommitFiles, openHistoryCommitDiff, openCommitFile, handleCommitAction]
  )
}
