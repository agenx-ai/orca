import type React from 'react'
import { BulkActionBar } from '../commit/bulk-action-bar'
import { SourceControlNotesShelf } from '../notes/notes-shelf'
import { SourceControlPanelContent } from './panel-content'
import { SourceControlPanelDialogs } from './panel-dialogs'
import type { SourceControlPanelReadyProps } from './panel-props'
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
              <SourceControlOperationRow
                model={model}
                worktreeId={rest.currentWorktreeId}
                pane={rest.changesPane}
              />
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
