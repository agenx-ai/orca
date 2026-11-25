import type React from 'react'
import { SourceControlBranchPicker } from '../branches/SourceControlBranchPicker'
import { BulkActionBar } from '../commit/bulk-action-bar'
import { SourceControlHeaderToolbar } from './header-toolbar'
import { SourceControlNotesShelf } from '../notes/notes-shelf'
import { SourceControlPanelContent } from './panel-content'
import { SourceControlPanelDialogs } from './panel-dialogs'
import type { SourceControlPanelReadyProps } from './panel-props'
import { useScmWriteGate } from '../scm/repos/scm-write-gate'

type PanelModelProps = Pick<SourceControlPanelReadyProps, 'model' | 'worktreePath'>

function PanelNotesShelf({ model, worktreePath }: PanelModelProps) {
  const { activeWorktreeId, diffCommentCount } = model
  if (!activeWorktreeId || !worktreePath || diffCommentCount === 0) {
    return null
  }
  return (
    <SourceControlNotesShelf
      activeWorktreeId={activeWorktreeId}
      activeGroupId={model.activeGroupId}
      diffCommentsForActive={model.diffCommentsForActive}
      diffCommentCount={diffCommentCount}
      diffCommentsExpanded={model.diffCommentsExpanded}
      setDiffCommentsExpanded={model.setDiffCommentsExpanded}
      diffCommentsCopied={model.diffCommentsCopied}
      handleCopyDiffComments={model.handleCopyDiffComments}
      setPendingDiffCommentsClear={model.setPendingDiffCommentsClear}
      deleteDiffComment={model.deleteDiffComment}
      handleOpenComment={model.handleOpenComment}
    />
  )
}

function PanelBulkActionBar({ model }: Pick<SourceControlPanelReadyProps, 'model'>) {
  const { writable } = useScmWriteGate()
  return (
    <fieldset disabled={!writable} className="contents">
      <BulkActionBar
        selectedCount={model.selectedKeys.size}
        stageableCount={model.bulkStagePaths.length}
        unstageableCount={model.bulkUnstagePaths.length}
        onStage={model.handleBulkStage}
        onUnstage={model.handleBulkUnstage}
        onClear={model.clearSelection}
        isExecuting={model.isExecutingBulk}
      />
    </fieldset>
  )
}

/**
 * The panel without its header toolbar and scroller, for a host that supplies both (the SCM
 * Changes pane): `header` renders first and the pane's scroller drives the virtual lists.
 */
export function SourceControlPanelBody(
  props: SourceControlPanelReadyProps & { header?: React.ReactNode }
) {
  const { header, model, ...rest } = props
  const { handleSourceControlKeyDown, selectedKeys, setSourceControlRoot } = model
  const hasSelection = selectedKeys.size > 0
  return (
    <>
      <div
        ref={setSourceControlRoot}
        className="relative flex flex-col"
        style={{ paddingBottom: hasSelection ? 50 : undefined }}
        onKeyDown={handleSourceControlKeyDown}
      >
        {header}
        <PanelNotesShelf model={model} worktreePath={rest.worktreePath} />
        <SourceControlPanelContent model={model} {...rest} />
        {hasSelection ? (
          // A zero-height sticky anchor keeps the absolutely positioned bar at the pane's bottom.
          <div className="sticky bottom-0 z-10 h-0">
            <PanelBulkActionBar model={model} />
          </div>
        ) : null}
      </div>
      <SourceControlPanelDialogs model={model} {...rest} />
    </>
  )
}

export function SourceControlPanelReady(props: SourceControlPanelReadyProps) {
  const { model, worktreePath } = props
  const {
    branchLineTotal,
    branchSummary,
    compareBaseRef,
    diffCommentCount,
    filterExpanded,
    filterQuery,
    gitIdentityDisplay,
    handleCreatePrHeaderClick,
    handleRelinkSuppressedGitHubPR,
    handleSourceControlKeyDown,
    handleToggleSourceControlViewMode,
    hostedReview,
    isCreatePrIntentInFlight,
    isCreatingPr,
    manualReviewUrl,
    openHostedReviewInChecks,
    prGenerating,
    refreshBranchCompare,
    selectedKeys,
    setBaseRefDialogOpen,
    setDiffCommentsExpanded,
    setFileListScrollElement,
    setFilterExpanded,
    setFilterQuery,
    setSourceControlRoot,
    settings,
    sourceControlViewMode,
    suppressedGitHubPRState,
    visibleCreatePrHeaderAction
  } = model

  return (
    <>
      <div
        ref={setSourceControlRoot}
        className={
          model.scope
            ? 'relative flex flex-col overflow-hidden'
            : 'relative flex h-full flex-col overflow-hidden'
        }
        onKeyDown={handleSourceControlKeyDown}
      >
        <SourceControlHeaderToolbar
          headControl={
            gitIdentityDisplay?.kind === 'branch' ? (
              <SourceControlBranchPicker model={model} />
            ) : undefined
          }
          filterQuery={filterQuery}
          filterExpanded={filterExpanded}
          onFilterQueryChange={setFilterQuery}
          onFilterExpandedChange={setFilterExpanded}
          visibleCreatePrHeaderAction={visibleCreatePrHeaderAction}
          hostedReview={hostedReview}
          isCreatePrIntentInFlight={isCreatePrIntentInFlight}
          isCreatingPr={isCreatingPr || prGenerating}
          onCreatePrHeaderClick={handleCreatePrHeaderClick}
          onOpenHostedReviewInChecks={openHostedReviewInChecks}
          suppressedGitHubPRNumber={
            suppressedGitHubPRState?.status === 'matched' ? suppressedGitHubPRState.number : null
          }
          onRelinkSuppressedGitHubPR={handleRelinkSuppressedGitHubPR}
          sourceControlViewMode={sourceControlViewMode}
          viewModeToggleDisabled={settings === null}
          onToggleViewMode={handleToggleSourceControlViewMode}
          onChangeBaseRef={() => setBaseRefDialogOpen(true)}
          onRefreshBranchCompare={() => void refreshBranchCompare()}
          branchCompareRefreshDisabled={!branchSummary || branchSummary.status === 'loading'}
          diffCommentCount={diffCommentCount}
          onExpandNotes={() => setDiffCommentsExpanded(true)}
          branchSummary={branchSummary}
          branchLineTotal={branchLineTotal}
          compareBaseRef={compareBaseRef}
          headDisplay={gitIdentityDisplay}
          manualReviewUrl={manualReviewUrl}
        />

        <PanelNotesShelf model={model} worktreePath={worktreePath} />

        <div
          ref={setFileListScrollElement}
          className="relative flex flex-1 flex-col overflow-auto scrollbar-sleek pt-1"
          style={{ paddingBottom: selectedKeys.size > 0 ? 50 : undefined }}
        >
          <SourceControlPanelContent {...props} />
        </div>

        {selectedKeys.size > 0 && <PanelBulkActionBar model={model} />}
      </div>

      <SourceControlPanelDialogs {...props} />
    </>
  )
}
