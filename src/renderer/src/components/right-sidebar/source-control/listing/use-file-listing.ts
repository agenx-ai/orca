import { useEffect, useMemo } from 'react'
import { deriveSourceControlPushRecovery } from '../sync/push-recovery'
import { isSourceControlAltSplitOpenModifier } from './split-open'
import { useSourceControlSelection, type FlatEntry } from './use-selection'
import { useSourceControlSubmoduleStatus } from './use-submodule-status'
import type { SourceControlActionError } from '../sync/action-error'
import { useSourceControlBulkActions } from '../commit/use-bulk-actions'
import type { SourceControlPanelViewState } from '../panel/use-panel-view-state'
import { useSourceControlGitHistory } from '../sync/use-git-history'
import type { SourceControlStatusRefresh } from '../sync/use-status-refresh'
import { useSourceControlFileProjection } from './use-file-projection'
import { useSourceControlRowOpening } from './use-row-opening'
import type { SourceControlWorktreeContext } from './use-worktree-context'
import {
  changeScopeKey,
  type SourceControlChangeScope,
  type SourceControlCommitScopeFiles
} from '../panel/change-scope'

export function useSourceControlFileListing({
  activeRemoteActionSequence,
  activeRepoTarget,
  activeWorktreeId,
  branchEntries,
  branchName,
  branchSummary,
  changeScope,
  collapsedSections,
  collapsedTreeDirs,
  commitScopeFiles,
  compareBaseRef,
  entries,
  filterQuery,
  headOid,
  isBranchVisible,
  isFolder,
  isGitHistoryNeeded,
  refreshActiveGitStatusAfterMutation,
  remoteActionError,
  repositoryHuge,
  rightSidebarTab,
  sourceControlGroupOrder,
  sourceControlRef,
  sourceControlViewMode,
  worktreeMap,
  worktreePath
}: {
  activeRemoteActionSequence: number | null
  activeRepoTarget: SourceControlWorktreeContext['activeRepoTarget']
  activeWorktreeId: string | null
  branchEntries: SourceControlWorktreeContext['branchEntries']
  branchName: string
  branchSummary: SourceControlWorktreeContext['branchSummary']
  changeScope: SourceControlChangeScope
  collapsedSections: Set<string>
  collapsedTreeDirs: Set<string>
  commitScopeFiles: SourceControlCommitScopeFiles | null
  compareBaseRef: string | null
  entries: SourceControlWorktreeContext['entries']
  filterQuery: string
  headOid: string | null | undefined
  isBranchVisible: boolean
  isFolder: boolean
  isGitHistoryNeeded: boolean
  refreshActiveGitStatusAfterMutation: SourceControlStatusRefresh['refreshActiveGitStatusAfterMutation']
  remoteActionError: SourceControlActionError | null
  repositoryHuge: SourceControlWorktreeContext['repositoryHuge']
  rightSidebarTab: SourceControlWorktreeContext['rightSidebarTab']
  sourceControlGroupOrder: SourceControlPanelViewState['sourceControlGroupOrder']
  sourceControlRef: SourceControlPanelViewState['sourceControlRef']
  sourceControlViewMode: SourceControlPanelViewState['sourceControlViewMode']
  worktreeMap: SourceControlWorktreeContext['worktreeMap']
  worktreePath: string | null
}) {
  const { expandedSubmoduleKeys, submoduleStatusByKey, toggleSubmodule } =
    useSourceControlSubmoduleStatus({
      activeWorktreeId,
      worktreePath,
      activeRepoTarget,
      entries
    })
  const {
    grouped,
    fileFilterState,
    normalizedFilter,
    isGitHistoryVisible,
    displaySections,
    unfilteredDisplaySectionsById,
    filteredBranchEntries,
    visibleTreeRowsBySection,
    visibleListRowsBySection,
    visibleBranchTreeRows,
    visibleSelectionEntries
  } = useSourceControlFileProjection({
    entries,
    branchEntries,
    changeScopeKind: changeScope.kind,
    commitScopeEntries:
      changeScope.kind === 'commit' &&
      commitScopeFiles?.status === 'ready' &&
      commitScopeFiles.commitId === changeScope.commit.id
        ? commitScopeFiles.entries
        : null,
    filterQuery,
    sourceControlGroupOrder,
    activeWorktreeId,
    worktreePath,
    isFolder,
    collapsedTreeDirs,
    expandedSubmoduleKeys,
    submoduleStatusByKey,
    sourceControlViewMode,
    collapsedSections
  })
  const { gitHistoryContextKey, gitHistoryState, refreshGitHistory, refreshGitHistoryRef } =
    useSourceControlGitHistory({
      activeRepoTarget,
      activeWorktreeId,
      worktreePath,
      branchName,
      compareBaseRef,
      // Unknown while compare loads; null when it settled without a base OID.
      compareBaseOid: !compareBaseRef
        ? null
        : !branchSummary || branchSummary.status === 'loading'
          ? undefined
          : (branchSummary.baseOid ?? null),
      headOid,
      isFolder,
      isBranchVisible,
      isGitHistoryNeeded,
      isGitHistoryVisible,
      worktreeMap
    })

  const flatEntriesByKey = useMemo(() => {
    const entries = new Map<string, FlatEntry>()
    for (const entry of visibleSelectionEntries) {
      entries.set(entry.key, entry)
    }
    return entries
  }, [visibleSelectionEntries])

  const visibleBranchPaths = useMemo(() => {
    const paths = new Set<string>()
    if (collapsedSections.has('branch') || changeScope.kind === 'commit') {
      return paths
    }
    if (sourceControlViewMode === 'tree') {
      for (const node of visibleBranchTreeRows) {
        if (node.type === 'file') {
          paths.add(node.entry.path)
        }
      }
    } else {
      for (const entry of filteredBranchEntries) {
        paths.add(entry.path)
      }
    }
    return paths
  }, [
    changeScope.kind,
    collapsedSections,
    sourceControlViewMode,
    visibleBranchTreeRows,
    filteredBranchEntries
  ])

  const {
    resolveSplitTargetGroupId,
    resolveSingleSelectSplitTargetGroupId,
    activeOpenRowKeys,
    handleOpenDiff,
    handleOpenFile,
    openCommittedDiff
  } = useSourceControlRowOpening({
    splitOpenModifier: isSourceControlAltSplitOpenModifier,
    activeWorktreeId,
    worktreePath,
    flatEntriesByKey,
    visibleBranchPaths,
    branchSummary
  })
  const { selectedKeys, handleSelect, handleContextMenu, clearSelection } =
    useSourceControlSelection({
      flatEntries: visibleSelectionEntries,
      flatEntriesByKey,
      onOpenDiff: handleOpenDiff,
      shouldOpenAsSplit: isSourceControlAltSplitOpenModifier,
      containerRef: sourceControlRef
    })

  useEffect(() => {
    clearSelection()
  }, [sourceControlViewMode, clearSelection])

  // A scope can hide selected rows; bulk actions must never act on rows the user cannot see.
  const scopeKey = changeScopeKey(changeScope)
  useEffect(() => {
    clearSelection()
  }, [scopeKey, clearSelection])

  useEffect(() => {
    clearSelection()
  }, [activeWorktreeId, rightSidebarTab, clearSelection])

  const {
    isExecutingBulk,
    setIsExecutingBulk,
    bulkStagePaths,
    bulkUnstagePaths,
    selectedKeySet,
    selectedEntries,
    stageEntries,
    unstageEntries,
    handleBulkStage,
    handleBulkUnstage,
    handleStageAllPaths,
    handleStageSectionPaths,
    handleUnstagePaths,
    handleStageAllPrimary,
    handleStageWorktreeChanges
  } = useSourceControlBulkActions({
    selectedKeys,
    flatEntriesByKey,
    activeRepoTarget,
    activeWorktreeId,
    worktreePath,
    grouped,
    isStatusTruncated: repositoryHuge !== undefined,
    clearSelection,
    refreshActiveGitStatusAfterMutation
  })
  const unresolvedConflicts = useMemo(
    () => entries.filter((entry) => entry.conflictStatus === 'unresolved' && entry.conflictKind),
    [entries]
  )
  const unresolvedConflictReviewEntries = useMemo(
    () =>
      unresolvedConflicts.map((entry) => ({
        path: entry.path,
        conflictKind: entry.conflictKind!
      })),
    [unresolvedConflicts]
  )
  const pushRecovery = useMemo(
    () =>
      deriveSourceControlPushRecovery({
        actionError: remoteActionError,
        currentBranchName: branchName || null,
        currentSequence: activeRemoteActionSequence
      }),
    [activeRemoteActionSequence, branchName, remoteActionError]
  )

  return {
    activeOpenRowKeys,
    bulkStagePaths,
    bulkUnstagePaths,
    clearSelection,
    displaySections,
    expandedSubmoduleKeys,
    fileFilterState,
    filteredBranchEntries,
    flatEntriesByKey,
    gitHistoryContextKey,
    gitHistoryState,
    grouped,
    handleBulkStage,
    handleBulkUnstage,
    handleContextMenu,
    handleOpenDiff,
    handleOpenFile,
    handleSelect,
    handleStageAllPaths,
    handleStageAllPrimary,
    handleStageSectionPaths,
    handleStageWorktreeChanges,
    handleUnstagePaths,
    isExecutingBulk,
    isGitHistoryVisible,
    normalizedFilter,
    openCommittedDiff,
    pushRecovery,
    refreshGitHistory,
    refreshGitHistoryRef,
    resolveSplitTargetGroupId,
    resolveSingleSelectSplitTargetGroupId,
    selectedEntries,
    selectedKeySet,
    selectedKeys,
    setIsExecutingBulk,
    stageEntries,
    submoduleStatusByKey,
    toggleSubmodule,
    unfilteredDisplaySectionsById,
    unresolvedConflictReviewEntries,
    unresolvedConflicts,
    unstageEntries,
    visibleBranchTreeRows,
    visibleListRowsBySection,
    visibleSelectionEntries,
    visibleTreeRowsBySection
  }
}

export type SourceControlFileListing = ReturnType<typeof useSourceControlFileListing>
