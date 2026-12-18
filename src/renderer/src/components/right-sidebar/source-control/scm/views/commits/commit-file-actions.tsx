import type React from 'react'
import { Copy, FileClock, FileDiff, FileInput, GitCompareArrows, History } from 'lucide-react'
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import type { GitBranchChangeEntry } from '../../../../../../../../shared/git/diff/git-diff-compare-types'
import type { SourceControlRowOpenEvent } from '../../../listing/split-open'
import {
  GitHistoryCommitFiles,
  type GitHistoryCommitFilesState
} from '../../../sync/git-history-commit-files'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmWriteGate } from '../../repos/scm-write-gate'
import { ScmViewRowAction } from '../scm-view-row-action'
import { useScmAltPressed, useTrackScmAlt } from '../use-scm-alt-pressed'
import {
  presentFileRevision,
  useCommitFileActions,
  type CommitFileActions,
  type CommitFileRevision
} from './use-commit-file-actions'

const PLAIN_OPEN: SourceControlRowOpenEvent = {
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false
}

type RowProps = {
  actions: CommitFileActions
  /** Called when an action runs: a stash's file may sit in its untracked commit. */
  revisionOf: (entry: GitBranchChangeEntry) => CommitFileRevision
  entry: GitBranchChangeEntry
}

/** Runs `run` on the revision holding the file: before the commit for a file it deleted. */
function atPresentRevision(
  { revisionOf, entry }: Pick<RowProps, 'revisionOf' | 'entry'>,
  run: (revision: CommitFileRevision) => void
): void {
  const revision = presentFileRevision(revisionOf(entry), entry)
  if (revision) {
    run(revision)
  }
}

/** GitLens `gitlens:file` inline: Open File at Revision (Alt: Open File), Open Changes with Working File. */
function CommitFileInlineActions({ actions, revisionOf, entry }: RowProps): React.JSX.Element {
  const t = useTranslate()
  const alt = useScmAltPressed()
  return (
    <>
      {alt ? (
        <ScmViewRowAction
          data-testid="scm-commit-file-open-working"
          label={t('sourceControl.changes.openFile', 'Open File')}
          onClick={() => actions.openWorkingFile(entry)}
        >
          <FileInput className="size-3" />
        </ScmViewRowAction>
      ) : presentFileRevision(revisionOf(entry), entry) ? (
        <ScmViewRowAction
          data-testid="scm-commit-file-open-revision"
          label={t('sourceControl.views.commitFiles.openRevision', 'Open File at Revision')}
          blockedReason={actions.revisionBlocked}
          onClick={() =>
            atPresentRevision({ revisionOf, entry }, (revision) =>
              actions.openRevision(revision, entry)
            )
          }
        >
          <FileClock className="size-3" />
        </ScmViewRowAction>
      ) : null}
      <ScmViewRowAction
        data-testid="scm-commit-file-compare-working"
        label={t(
          'sourceControl.views.commitFiles.compareWorking',
          'Open Changes with Working File'
        )}
        blockedReason={actions.compareBlocked}
        onClick={() => actions.compareWithWorking(revisionOf(entry), entry)}
      >
        <GitCompareArrows className="size-3" />
      </ScmViewRowAction>
    </>
  )
}

function BlockableItem({
  icon: Icon,
  label,
  reason,
  testId,
  onSelect
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  reason: string | null
  testId: string
  onSelect: () => void
}): React.JSX.Element {
  return (
    <MenuItemBlockedReason
      reason={reason}
      label={label}
      side="right"
      render={(props) => (
        <ContextMenuItem
          data-testid={testId}
          disabled={props.disabled}
          aria-label={props['aria-label']}
          onSelect={onSelect}
        >
          <Icon className="size-3.5" />
          {label}
        </ContextMenuItem>
      )}
    />
  )
}

function CommitFileMenuItems({
  actions,
  revisionOf,
  entry,
  onOpenChanges
}: RowProps & { onOpenChanges: () => void }): React.JSX.Element {
  const t = useTranslate()
  const gate = useScmWriteGate()
  const deleted = entry.status === 'deleted'
  // A deletion reads the version before it; a stash's rows do not know that commit.
  const present = presentFileRevision(revisionOf(entry), entry) !== null
  return (
    <>
      <ContextMenuItem data-testid="scm-commit-file-open-changes" onSelect={onOpenChanges}>
        <FileDiff className="size-3.5" />
        {t('sourceControl.views.openChanges', 'Open Changes')}
      </ContextMenuItem>
      {present ? (
        <BlockableItem
          icon={FileClock}
          testId="scm-commit-file-menu-open-revision"
          label={t('sourceControl.views.commitFiles.openRevision', 'Open File at Revision')}
          reason={actions.revisionBlocked}
          onSelect={() =>
            atPresentRevision({ revisionOf, entry }, (revision) =>
              actions.openRevision(revision, entry)
            )
          }
        />
      ) : null}
      <BlockableItem
        icon={GitCompareArrows}
        testId="scm-commit-file-menu-compare-working"
        label={t(
          'sourceControl.views.commitFiles.compareWorking',
          'Open Changes with Working File'
        )}
        reason={actions.compareBlocked}
        onSelect={() => actions.compareWithWorking(revisionOf(entry), entry)}
      />
      {present ? (
        <>
          <ContextMenuSeparator />
          <BlockableItem
            icon={History}
            testId="scm-commit-file-restore"
            label={
              deleted
                ? t(
                    'sourceControl.views.commitFiles.restoreBeforeDeletion',
                    'Restore Version Before Deletion…'
                  )
                : t('sourceControl.views.commitFiles.restore', 'Restore This Version…')
            }
            reason={gate.reason ?? actions.revisionBlocked}
            onSelect={() =>
              atPresentRevision(
                { revisionOf, entry },
                (revision) => void actions.restore(revision, entry)
              )
            }
          />
        </>
      ) : null}
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => actions.copyPath(entry)}>
        <Copy className="size-3.5" />
        {t('auto.components.right.sidebar.FileExplorerRow.b5d436aa30', 'Copy Path')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => actions.copyRelativePath(entry)}>
        <Copy className="size-3.5" />
        {t('auto.components.right.sidebar.FileExplorerRow.66a29dde82', 'Copy Relative Path')}
      </ContextMenuItem>
    </>
  )
}

/** A commit's or stash's files with GitLens' file actions; `revisionOf` names the commit holding each. */
export function ScmCommitFiles({
  repo,
  state,
  selectionPrefix,
  revisionOf,
  onOpenFile
}: {
  repo: ScmRepo
  state: GitHistoryCommitFilesState
  selectionPrefix: string
  revisionOf: (entry: GitBranchChangeEntry) => CommitFileRevision
  onOpenFile: (entry: GitBranchChangeEntry, event: SourceControlRowOpenEvent) => void
}): React.JSX.Element {
  useTrackScmAlt()
  const actions = useCommitFileActions(repo)
  return (
    <GitHistoryCommitFiles
      selectionPrefix={selectionPrefix}
      state={state}
      onOpenFile={onOpenFile}
      fileActions={{
        inline: (entry) => (
          <CommitFileInlineActions actions={actions} revisionOf={revisionOf} entry={entry} />
        ),
        menu: (entry) => (
          <CommitFileMenuItems
            actions={actions}
            revisionOf={revisionOf}
            entry={entry}
            onOpenChanges={() => onOpenFile(entry, PLAIN_OPEN)}
          />
        )
      }}
    />
  )
}
