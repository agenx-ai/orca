import type React from 'react'
import { SourceControlBranchPicker } from '../branches/SourceControlBranchPicker'
import { BulkActionBar } from '../commit/bulk-action-bar'
import { SourceControlHeaderToolbar } from './header-toolbar'
import { SourceControlNotesShelf } from '../notes/notes-shelf'
import { SourceControlPanelContent } from './panel-content'
import { SourceControlPanelDialogs } from './panel-dialogs'
import { SourceControlChangeScopeBar } from './change-scope-bar'
import { GitGraphOpenButton, useGitGraphSupport } from '../sync/git-graph-open-button'
import type { SourceControlRowOpenEvent } from '../listing/split-open'
import { openGitGraph } from '@/lib/source-control/graph/git-graph-tab'
import type { SourceControlPanelReadyProps } from './panel-props'
import { cn } from '@/lib/class-names'
import {
  SourceControlHeaderOverflowMenu,
  type SourceControlPanelActions
} from './header-overflow-menu'
import { useSourceControlScope } from './worktree-scope'
import { SourceControlOperationRow } from './panel-operation-row'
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
  const { writable } = useScmWriteGate()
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
        {model.conflictOperation === 'unknown' ? null : (
          // No header toolbar here, so the paused operation's row heads the body.
          <fieldset disabled={!writable} className="contents">
            <div className="px-3 py-1">
              <SourceControlOperationRow model={model} worktreeId={rest.currentWorktreeId} />
            </div>
          </fieldset>
        )}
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
  const { currentWorktreeId, model, worktreePath } = props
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
    openHostedReviewInChecks,
    prGenerating,
    isGitHistoryVisible,
    refreshBranchCompare,
    resolveSplitTargetGroupId,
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
  // One probe per panel: the header Graph button and the scope menu's Graph item share it.
  const graphSupport = useGitGraphSupport(currentWorktreeId, isGitHistoryVisible)
  // A folder card's header owns filter, Graph and overflow; the selected panel's file-list header does.
  const scope = useSourceControlScope()
  const embedded = scope !== null
  // A folder card's Graph opens in the folder workspace that shows the card.
  const placementWorkspaceId = scope?.placementWorkspaceId
  const openGraph = (event?: SourceControlRowOpenEvent): void => {
    void openGitGraph(
      currentWorktreeId,
      () => resolveSplitTargetGroupId(event),
      placementWorkspaceId
    )
  }
  const panelActions: SourceControlPanelActions = {
    sourceControlViewMode,
    viewModeToggleDisabled: settings === null,
    onToggleViewMode: handleToggleSourceControlViewMode,
    onChangeBaseRef: () => setBaseRefDialogOpen(true),
    onRefreshBranchCompare: () => void refreshBranchCompare(),
    branchCompareRefreshDisabled: !branchSummary || branchSummary.status === 'loading',
    diffCommentCount,
    onExpandNotes: () => setDiffCommentsExpanded(true),
    onOpenGitGraph: isGitHistoryVisible ? () => openGraph() : undefined,
    gitGraphDisabled: graphSupport.support !== true
  }
  const filter = {
    filterQuery,
    filterExpanded,
    onFilterQueryChange: setFilterQuery,
    onFilterExpandedChange: setFilterExpanded
  }

  // Sits under the commit composer, so it renders inside the scrolling content.
  const fileListHeader = isGitHistoryVisible ? (
    <SourceControlChangeScopeBar
      {...props}
      graphSupported={graphSupport.support === true}
      filter={embedded ? null : filter}
      overflowMenu={
        embedded ? null : (
          <SourceControlHeaderOverflowMenu panelActions={panelActions} triggerClassName="size-5" />
        )
      }
    />
  ) : null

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
          {...filter}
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
          panelActions={panelActions}
          onRefreshBranchCompare={panelActions.onRefreshBranchCompare}
          branchSummary={branchSummary}
          branchLineTotal={branchLineTotal}
          compareBaseRef={compareBaseRef}
          headDisplay={gitIdentityDisplay}
          operationRow={
            model.conflictOperation === 'unknown' ? null : (
              <SourceControlOperationRow model={model} worktreeId={currentWorktreeId} />
            )
          }
          graphControl={
            isGitHistoryVisible ? (
              <GitGraphOpenButton
                worktreeId={currentWorktreeId}
                support={graphSupport}
                onOpen={openGraph}
              />
            ) : null
          }
          toolsInFileListHeader={isGitHistoryVisible}
        />

        <PanelNotesShelf model={model} worktreePath={worktreePath} />

        <div
          ref={setFileListScrollElement}
          className={cn(
            // Focused controls after the sticky file-list header scroll clear of it. Sections stay
            // direct children: the virtualized lists re-measure their offset from scroller children.
            'relative flex flex-1 flex-col overflow-auto scrollbar-sleek pt-1 [&>[data-file-list-header]~*_*]:scroll-mt-[38px]',
            // Scroll anchoring would re-anchor to a vanished result row and move the stuck filter input.
            !embedded && (filterExpanded || filterQuery.trim()) && '[overflow-anchor:none]'
          )}
          style={{ paddingBottom: selectedKeys.size > 0 ? 50 : undefined }}
        >
          <SourceControlPanelContent {...props} fileListHeader={fileListHeader} />
        </div>

        {selectedKeys.size > 0 && <PanelBulkActionBar model={model} />}
      </div>

      <SourceControlPanelDialogs {...props} />
    </>
  )
}
