import { useGitCommitActionsSupport } from '@/runtime/source-control/git/git-commit-actions-capability'
import { shouldShowSourceControlCompareUnavailableCard } from './header-toolbar'
import { shouldRenderCommitArea } from '../commit/component-gates'
import { SourceControlBranchSection } from '../listing/branch-section'
import { SourceControlContentStatus } from '../listing/content-status'
import { SourceControlUncommittedSections } from '../listing/uncommitted-sections'
import { CompareUnavailable } from '../sync/compare-summary'
import { SourceControlCommitSurface } from './commit-surface'
import { SourceControlForkPushNotice } from './fork-push-notice'
import type { SourceControlPanelReadyProps } from './panel-props'
import { useScmWriteGate } from '../scm/repos/scm-write-gate'

export function SourceControlPanelContent(props: SourceControlPanelReadyProps) {
  const { activeWorktree, currentWorktreeId, model, worktreePath } = props
  const { writable } = useScmWriteGate()
  const {
    activeConnectionId,
    activeOpenRowKeys,
    branchEntries,
    branchSummary,
    collapsedSections,
    collapsedTreeDirs,
    conflictOperation,
    diffCommentCountByPath,
    displaySections,
    expandedSubmoduleKeys,
    fileFilterState,
    fileListScrollElement,
    filterQuery,
    filteredBranchEntries,
    handleAbortOperationForConflict,
    handleCompleteMerge,
    handleContextMenu,
    handleOpenDiff,
    handleOpenFile,
    handleResolveConflictsWithAI,
    handleSelect,
    handleResolveConflict,
    handleStage,
    handleStageAllPaths,
    handleStageSectionPaths,
    handleStageWorktreeChanges,
    handleUnstage,
    handleUnstagePaths,
    hasUncommittedEntries,
    isResolvingConflictsWithAI,
    isAbortingOperation,
    isCheckingRecoveryAdmission,
    isCommitting,
    isExecutingBulk,
    normalizedFilter,
    openAllDiffs,
    openBranchAllDiffs,
    openCommittedDiff,
    openConflictReview,
    refreshActiveGitStatus,
    refreshBranchCompare,
    repositoryHuge,
    requestDiscardAllInArea,
    requestDiscardEntry,
    requestDiscardPaths,
    revealInExplorer,
    selectedKeySet,
    setBaseRefDialogOpen,
    sourceControlAiActionsVisible,
    sourceControlViewMode,
    statusReadError,
    toggleSection,
    toggleSubmodule,
    toggleTreeDir,
    unresolvedConflictReviewEntries,
    unresolvedConflicts,
    unfilteredDisplaySectionsById,
    visibleBranchTreeRows,
    visibleListRowsBySection,
    visibleTreeRowsBySection
  } = model

  const recovery = useGitCommitActionsSupport(
    conflictOperation === 'revert' ? model.activeRepoTarget : null
  )
  const hasFilteredUncommittedEntries = displaySections.length > 0
  const hasFilteredBranchEntries = filteredBranchEntries.length > 0
  const showGenericEmptyState =
    statusReadError === undefined &&
    !hasUncommittedEntries &&
    branchSummary?.status === 'ready' &&
    branchEntries.length === 0

  return (
    <>
      <fieldset disabled={!writable} className="contents">
        <SourceControlContentStatus
          unresolvedConflictCount={unresolvedConflictReviewEntries.length}
          conflictOperation={conflictOperation}
          sourceControlAiActionsVisible={sourceControlAiActionsVisible}
          isRecoveryBusy={isCheckingRecoveryAdmission || isResolvingConflictsWithAI}
          isAbortingOperation={isAbortingOperation}
          onAbortOperation={handleAbortOperationForConflict}
          isCompletingMerge={isCommitting}
          onCompleteMerge={() => void handleCompleteMerge()}
          onResolveWithAi={() => void handleResolveConflictsWithAI()}
          onReviewConflicts={() => {
            openConflictReview(
              currentWorktreeId,
              worktreePath,
              unresolvedConflictReviewEntries,
              'live-summary'
            )
          }}
          repositoryHuge={repositoryHuge}
          statusReadError={statusReadError}
          worktreeId={currentWorktreeId}
          onRetryStatus={refreshActiveGitStatus}
          onStageAllChanges={handleStageWorktreeChanges}
          isExecutingBulk={isExecutingBulk}
          showGenericEmptyState={showGenericEmptyState}
          normalizedFilter={normalizedFilter}
          branchBaseRef={branchSummary?.baseRef ?? null}
          filterTooLarge={fileFilterState.tooLarge}
          hasFilteredUncommittedEntries={hasFilteredUncommittedEntries}
          hasFilteredBranchEntries={hasFilteredBranchEntries}
          filterQuery={filterQuery}
          continueAction={props.changesPane?.continueAction}
        />

        {/* Keep CommitArea through clean/mid-commit states (#1448); only active conflict operations replace the action surface. */}
        <SourceControlForkPushNotice pushTarget={activeWorktree.pushTarget ?? null} />

        {shouldRenderCommitArea(
          unresolvedConflicts.length,
          conflictOperation,
          recovery.supported
        ) && (
          <SourceControlCommitSurface {...props} showGenericEmptyState={showGenericEmptyState} />
        )}
      </fieldset>

      {hasFilteredUncommittedEntries && (
        <SourceControlUncommittedSections
          displaySections={displaySections}
          unfilteredDisplaySectionsById={unfilteredDisplaySectionsById}
          normalizedFilter={normalizedFilter}
          collapsedSections={collapsedSections}
          toggleSection={toggleSection}
          onViewSection={(sectionViewAction) => {
            if (sectionViewAction.kind === 'conflict-review') {
              openConflictReview(
                currentWorktreeId,
                worktreePath,
                sectionViewAction.entries,
                'live-summary'
              )
            } else {
              openAllDiffs(
                currentWorktreeId,
                worktreePath,
                undefined,
                sectionViewAction.area,
                sectionViewAction.entries
              )
            }
          }}
          isExecutingBulk={isExecutingBulk}
          requestDiscardAllInArea={requestDiscardAllInArea}
          handleStageAllPaths={handleStageAllPaths}
          handleStageSectionPaths={handleStageSectionPaths}
          handleUnstagePaths={handleUnstagePaths}
          sourceControlViewMode={sourceControlViewMode}
          visibleTreeRowsBySection={visibleTreeRowsBySection}
          visibleListRowsBySection={visibleListRowsBySection}
          fileListScrollElement={fileListScrollElement}
          collapsedTreeDirs={collapsedTreeDirs}
          toggleTreeDir={toggleTreeDir}
          requestDiscardPaths={requestDiscardPaths}
          expandedSubmoduleKeys={expandedSubmoduleKeys}
          toggleSubmodule={toggleSubmodule}
          currentWorktreeId={currentWorktreeId}
          worktreePath={worktreePath}
          selectedKeySet={selectedKeySet}
          activeOpenRowKeys={activeOpenRowKeys}
          handleSelect={handleSelect}
          handleContextMenu={handleContextMenu}
          revealInExplorer={revealInExplorer}
          activeConnectionId={activeConnectionId}
          handleOpenDiff={handleOpenDiff}
          handleOpenFile={handleOpenFile}
          handleStage={handleStage}
          handleResolveConflict={handleResolveConflict}
          handleUnstage={handleUnstage}
          requestDiscardEntry={requestDiscardEntry}
          diffCommentCountByPath={diffCommentCountByPath}
        />
      )}

      {props.branchContext}

      {shouldShowSourceControlCompareUnavailableCard(
        branchSummary,
        hasUncommittedEntries,
        branchEntries.length > 0,
        Boolean(normalizedFilter)
      ) && branchSummary ? (
        <CompareUnavailable
          summary={branchSummary}
          onChangeBaseRef={() => setBaseRefDialogOpen(true)}
          onRetry={() => void refreshBranchCompare()}
        />
      ) : null}

      {branchSummary?.status === 'ready' && hasFilteredBranchEntries && (
        <SourceControlBranchSection
          activeOpenRowKeys={activeOpenRowKeys}
          branchSummary={branchSummary}
          filteredBranchEntries={filteredBranchEntries}
          totalBranchEntryCount={branchEntries.length}
          collapsedSections={collapsedSections}
          toggleSection={toggleSection}
          sourceControlViewMode={sourceControlViewMode}
          visibleBranchTreeRows={visibleBranchTreeRows}
          fileListScrollElement={fileListScrollElement}
          collapsedTreeDirs={collapsedTreeDirs}
          toggleTreeDir={toggleTreeDir}
          currentWorktreeId={currentWorktreeId}
          worktreePath={worktreePath}
          revealInExplorer={revealInExplorer}
          activeConnectionId={activeConnectionId}
          openCommittedDiff={openCommittedDiff}
          openBranchAllDiffs={openBranchAllDiffs}
          diffCommentCountByPath={diffCommentCountByPath}
        />
      )}
    </>
  )
}
