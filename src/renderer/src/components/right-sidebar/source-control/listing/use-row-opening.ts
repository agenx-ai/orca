import {
  useSourceControlState,
  sourceControlScopeRuntimeEnvironmentId,
  useSourceControlScope
} from '../panel/worktree-scope'
import { useCallback, useMemo } from 'react'
import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'
import { openUncommittedEntry } from './open-uncommitted-entry'
import { useAppStore } from '@/store'
import { joinGitFilePath } from '@/lib/path'
import { openFileIndex } from '@/store/slices/editor/tabs/workspace-editor-files'
import { worktreeHostFoldsUnicodeSpellings } from '@/runtime/hosts/platform/worktree-host-folds-unicode-spellings'
import { workingFileOwner } from '@/components/editor/panel/editor-working-file-owner'
import type {
  GitBranchChangeEntry,
  GitBranchCompareSummary
} from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import { buildActiveOpenFileSignature, buildActiveOpenRowKeys } from './active-open-file-keys'
import type { FlatEntry } from './use-selection'
import {
  isSourceControlSplitOpenModifier,
  shouldOpenSourceControlRowAsPreview,
  type SourceControlRowOpenEvent
} from './split-open'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'

// Keep row indexes out of the memoized host lookup's closure.
function availableRowKeys(
  entries: ReadonlyMap<string, FlatEntry>,
  branchPaths: ReadonlySet<string>
) {
  const prefix = 'branch::'
  return {
    has: (key: string) =>
      entries.has(key) || (key.startsWith(prefix) && branchPaths.has(key.slice(prefix.length)))
  }
}

function useActiveOpenRowKeys(
  activeOpenFileSignature: string | null,
  flatEntriesByKey: ReadonlyMap<string, FlatEntry>,
  visibleBranchPaths: ReadonlySet<string>,
  activeWorktreeId: string | null,
  worktreePath: string | null
) {
  return useMemo(
    () =>
      buildActiveOpenRowKeys(
        activeOpenFileSignature,
        availableRowKeys(flatEntriesByKey, visibleBranchPaths),
        () => worktreeHostFoldsUnicodeSpellings(activeWorktreeId, worktreePath)
      ),
    [flatEntriesByKey, visibleBranchPaths, activeOpenFileSignature, activeWorktreeId, worktreePath]
  )
}

export function useSourceControlRowOpening({
  splitOpenModifier,
  activeWorktreeId,
  worktreePath,
  flatEntriesByKey,
  visibleBranchPaths,
  branchSummary
}: {
  splitOpenModifier: (event: SourceControlRowOpenEvent) => boolean
  activeWorktreeId: string | null
  worktreePath: string | null
  flatEntriesByKey: ReadonlyMap<string, FlatEntry>
  visibleBranchPaths: ReadonlySet<string>
  branchSummary: GitBranchCompareSummary | null
}) {
  const scope = useSourceControlScope()
  const executionHostId = scope?.executionHostId
  const placementWorkspaceId = scope?.placementWorkspaceId
  const placementId = placementWorkspaceId ?? activeWorktreeId
  const runtimeEnvironmentId = sourceControlScopeRuntimeEnvironmentId(scope)
  const isMac = getShortcutPlatform() === 'darwin'

  // Modifier-click opens a right split to preserve the current pane.
  const resolveSplitTargetGroupIdWith = useCallback(
    (
      event: SourceControlRowOpenEvent | undefined,
      accepts: (event: SourceControlRowOpenEvent) => boolean
    ): string | undefined => {
      if (!event || !activeWorktreeId || !accepts(event)) {
        return undefined
      }
      const state = useAppStore.getState()
      const sourceGroupId =
        state.activeGroupIdByWorktree[placementId ?? activeWorktreeId] ??
        state.groupsByWorktree[placementId ?? activeWorktreeId]?.[0]?.id
      if (!sourceGroupId) {
        return undefined
      }
      return (
        state.createEmptySplitGroup(placementId ?? activeWorktreeId, sourceGroupId, 'right') ??
        undefined
      )
    },
    [placementId, activeWorktreeId]
  )
  const resolveSplitTargetGroupId = useCallback(
    (event?: SourceControlRowOpenEvent): string | undefined =>
      resolveSplitTargetGroupIdWith(event, splitOpenModifier),
    [resolveSplitTargetGroupIdWith, splitOpenModifier]
  )
  // Rows in a single-select list use the platform primary, Shift or Alt, as on upstream.
  const resolveSingleSelectSplitTargetGroupId = useCallback(
    (event?: SourceControlRowOpenEvent): string | undefined =>
      resolveSplitTargetGroupIdWith(event, (candidate) =>
        isSourceControlSplitOpenModifier(candidate, isMac)
      ),
    [resolveSplitTargetGroupIdWith, isMac]
  )

  // Use a primitive signature so unrelated store writes do not rerender; return null for non-editor tabs.
  const activeOpenFileSignature = useSourceControlState((s) => {
    if (
      !activeWorktreeId ||
      s.activeTabTypeByWorktree?.[placementId ?? activeWorktreeId] !== 'editor'
    ) {
      return null
    }
    const activeFileId = s.activeFileIdByWorktree?.[placementId ?? activeWorktreeId]
    if (!activeFileId) {
      return null
    }
    const activeFile = openFileIndex(s.openFiles).get(activeFileId)
    return activeFile?.worktreeId === activeWorktreeId
      ? buildActiveOpenFileSignature(
          activeFile.diffSource,
          activeFile.relativePath,
          activeFile.branchCompare,
          branchSummary
        )
      : null
  })
  const activeOpenRowKeys = useActiveOpenRowKeys(
    activeOpenFileSignature,
    flatEntriesByKey,
    visibleBranchPaths,
    activeWorktreeId,
    worktreePath
  )

  const handleOpenDiff = useCallback(
    (entry: GitStatusEntry, event?: SourceControlRowOpenEvent) => {
      if (!activeWorktreeId || !worktreePath) {
        return
      }
      const targetGroupId = resolveSplitTargetGroupId(event)
      const openAsPreview = shouldOpenSourceControlRowAsPreview(event, targetGroupId)
      openUncommittedEntry(useAppStore.getState(), activeWorktreeId, worktreePath, entry, {
        targetGroupId,
        preview: openAsPreview,
        placementWorkspaceId,
        executionHostId,
        runtimeEnvironmentId
      })
    },
    [
      placementWorkspaceId,
      executionHostId,
      runtimeEnvironmentId,
      activeWorktreeId,
      worktreePath,
      resolveSplitTargetGroupId
    ]
  )

  const handleOpenFile = useCallback(
    (entry: GitStatusEntry, event?: SourceControlRowOpenEvent) => {
      if (!activeWorktreeId || !worktreePath) {
        return
      }
      useAppStore.getState().openFile(
        {
          filePath: joinGitFilePath(worktreePath, entry.path),
          ...workingFileOwner({ worktreeId: activeWorktreeId, relativePath: entry.path }),
          language: detectLanguage(entry.path),
          mode: 'edit',
          runtimeEnvironmentId
        },
        {
          // Inline buttons sit outside the multi-select list rows, like committed rows.
          targetGroupId: resolveSingleSelectSplitTargetGroupId(event),
          preview: false,
          placementWorkspaceId,
          executionHostId
        }
      )
    },
    [
      placementWorkspaceId,
      executionHostId,
      runtimeEnvironmentId,
      activeWorktreeId,
      worktreePath,
      resolveSingleSelectSplitTargetGroupId
    ]
  )

  const openCommittedDiff = useCallback(
    (entry: GitBranchChangeEntry, event?: SourceControlRowOpenEvent) => {
      if (
        !activeWorktreeId ||
        !worktreePath ||
        !branchSummary ||
        branchSummary.status !== 'ready'
      ) {
        return
      }
      // Committed rows sit outside `visibleSelectionEntries`, so they never multi-select.
      const targetGroupId = resolveSingleSelectSplitTargetGroupId(event)
      useAppStore
        .getState()
        .openBranchDiff(
          activeWorktreeId,
          worktreePath,
          entry,
          branchSummary,
          detectLanguage(entry.path),
          {
            targetGroupId,
            preview: shouldOpenSourceControlRowAsPreview(event, targetGroupId),
            placementWorkspaceId,
            executionHostId,
            runtimeEnvironmentId
          }
        )
    },
    [
      placementWorkspaceId,
      executionHostId,
      runtimeEnvironmentId,
      activeWorktreeId,
      branchSummary,
      resolveSingleSelectSplitTargetGroupId,
      worktreePath
    ]
  )

  return {
    resolveSplitTargetGroupId,
    resolveSingleSelectSplitTargetGroupId,
    activeOpenRowKeys,
    handleOpenDiff,
    handleOpenFile,
    openCommittedDiff
  }
}
