import React from 'react'
import { Archive, ArchiveRestore, FileDiff, PackageOpen, Trash2 } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import type { GitStashEntry } from '../../../../../../../../shared/git/stash/git-stash'
import type { GitBranchChangeEntry } from '../../../../../../../../shared/git/diff/git-diff-compare-types'
import type { SourceControlRowOpenEvent } from '../../../listing/split-open'
import type { GitHistoryCommitFilesState } from '../../../sync/git-history-commit-files'
import type { CommitNodeActions } from '../commits/commit-node-menu'
import { ScmCommitFiles } from '../commits/commit-file-actions'
import type { CommitFileRevision } from '../commits/use-commit-file-actions'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { ScmViewRowAction } from '../scm-view-row-action'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import { StashNodeMenu } from './stash-node-menu'
import { openAllStashChanges } from './stash-rows'
import type { StashActions } from './use-stash-actions'

/** One stash: message, `on <branch>` and age; expands to its files. Open All Changes is a row action. */
export function StashNode({
  entry,
  item,
  depth,
  expanded,
  files,
  loadedAt,
  actions,
  commitActions,
  repo,
  onToggle,
  onOpenFile,
  revisionOf
}: {
  repo: ScmRepo
  entry: GitStashEntry
  /** The stash as a history item (stashHistoryItem). */
  item: GitHistoryItem
  depth: number
  expanded: boolean
  files: GitHistoryCommitFilesState | undefined
  loadedAt: number
  actions: StashActions
  commitActions: CommitNodeActions
  onToggle: () => void
  /** Opens one of the stash's files, tracked or untracked. */
  onOpenFile: (file: GitBranchChangeEntry, event?: SourceControlRowOpenEvent) => void
  /** The commit holding one of the stash's files: the stash, or its untracked-files commit. */
  revisionOf: (file: GitBranchChangeEntry) => CommitFileRevision
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const age =
    item.timestamp !== undefined && loadedAt > 0
      ? formatUiRelativeTime(item.timestamp - loadedAt, intlLocale)
      : ''
  const description = [
    entry.branch
      ? t('sourceControl.views.stashes.onBranch', 'on {{branch}}', { branch: entry.branch })
      : '',
    age
  ]
    .filter(Boolean)
    .join(' • ')
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <ScmViewTreeRow
            nodeId={`stash:${entry.commit}`}
            data-testid="scm-stash-row"
            data-stash={entry.commit}
            depth={depth}
            expanded={expanded}
            icon={<Archive className="size-3.5 text-muted-foreground" />}
            label={item.subject}
            description={description}
            tooltip={`${entry.selector}  ${entry.message}`}
            onActivate={onToggle}
            actions={
              <>
                <ScmViewRowAction
                  data-testid="scm-stash-apply"
                  label={t('sourceControl.views.stashes.apply', 'Apply Stash')}
                  blockedReason={actions.blocked}
                  disabled={actions.busy}
                  onClick={() => actions.apply(entry, false)}
                >
                  <ArchiveRestore className="size-3" />
                </ScmViewRowAction>
                <ScmViewRowAction
                  data-testid="scm-stash-pop"
                  label={t('sourceControl.views.stashes.pop', 'Pop Stash')}
                  blockedReason={actions.blocked}
                  disabled={actions.busy}
                  onClick={() => actions.apply(entry, true)}
                >
                  <PackageOpen className="size-3" />
                </ScmViewRowAction>
                {/* GitLens's stash row: Apply, Pop, Open All Changes, Drop. */}
                <ScmViewRowAction
                  data-testid="scm-stash-open-changes"
                  label={t('sourceControl.views.inlineActions.openAllChanges', 'Open All Changes')}
                  onClick={() => void openAllStashChanges(entry, item, commitActions)}
                >
                  <FileDiff className="size-3" />
                </ScmViewRowAction>
                <ScmViewRowAction
                  data-testid="scm-stash-drop"
                  label={t('sourceControl.views.stashes.drop', 'Drop Stash...')}
                  blockedReason={actions.blocked}
                  disabled={actions.busy}
                  onClick={() => actions.requestDrop(entry)}
                >
                  <Trash2 className="size-3" />
                </ScmViewRowAction>
              </>
            }
          />
        </ContextMenuTrigger>
        <StashNodeMenu entry={entry} item={item} actions={actions} commitActions={commitActions} />
      </ContextMenu>
      {expanded ? (
        <div style={{ paddingLeft: depth * SCM_VIEW_INDENT_PX }}>
          <ScmCommitFiles
            repo={repo}
            selectionPrefix={`stash:${entry.commit}`}
            state={files ?? { status: 'loading' }}
            revisionOf={revisionOf}
            onOpenFile={onOpenFile}
          />
        </div>
      ) : null}
    </>
  )
}
