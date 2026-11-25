import React from 'react'
import { ArrowUp, GitCommitHorizontal } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiCoarseRelativeTime } from '@/i18n/relative-time-format'
import { dedupeRemoteTrackingRefs } from '../../../../../../../../shared/git/history/git-history-ref-display'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import {
  GitHistoryCommitFiles,
  type GitHistoryCommitFilesState
} from '../../../sync/git-history-commit-files'
import { GitHistoryRefBadge } from '../../../sync/git-history-row'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { CommitNodeMenu, type CommitNodeActions } from './commit-node-menu'

const MAX_REF_BADGES = 2

function UnpushedIcon(): React.JSX.Element {
  const t = useTranslate()
  const label = t('sourceControl.views.commitNotPushed', 'Not yet pushed')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ArrowUp
          className="size-3.5 text-status-warning"
          aria-label={label}
          data-testid="scm-commit-unpushed"
        />
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/** One commit: ref badges, subject, author and age; unpushed commits show a yellow ↑. Expands to its files. */
export function CommitNode({
  item,
  depth,
  unpushed,
  expanded,
  files,
  loadedAt,
  repo,
  actions,
  inHeadHistory = false,
  onToggle
}: {
  item: GitHistoryItem
  depth: number
  unpushed: boolean
  expanded: boolean
  files: GitHistoryCommitFilesState | undefined
  /** When the page arrived; the age counts from it so renders stay pure. */
  loadedAt: number
  repo: ScmRepo
  actions: CommitNodeActions
  /** The row lists HEAD's own history: Undo may apply, Cherry Pick does not. */
  inHeadHistory?: boolean
  onToggle: () => void
}): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const refs = dedupeRemoteTrackingRefs(item.references ?? [])
  const age =
    item.timestamp !== undefined && loadedAt > 0
      ? formatUiCoarseRelativeTime(item.timestamp - loadedAt, intlLocale)
      : ''
  const description = [item.author, age].filter(Boolean).join(', ')
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <ScmViewTreeRow
            data-testid="scm-commit-row"
            data-commit={item.id}
            data-unpushed={unpushed ? 'true' : undefined}
            depth={depth}
            expanded={expanded}
            icon={
              unpushed ? (
                <UnpushedIcon />
              ) : (
                <GitCommitHorizontal className="size-3.5 text-muted-foreground" />
              )
            }
            leading={
              refs.length > 0 ? (
                <span className="flex shrink-0 items-center gap-0.5">
                  {refs.slice(0, MAX_REF_BADGES).map((ref) => (
                    <GitHistoryRefBadge key={ref.id} itemRef={ref} />
                  ))}
                  {refs.length > MAX_REF_BADGES ? (
                    <span className="text-3xs text-muted-foreground">
                      +{refs.length - MAX_REF_BADGES}
                    </span>
                  ) : null}
                </span>
              ) : null
            }
            label={item.subject}
            description={description}
            tooltip={`${item.displayId ?? item.id.slice(0, 7)}  ${item.message || item.subject}`}
            onActivate={onToggle}
          />
        </ContextMenuTrigger>
        <CommitNodeMenu
          item={item}
          repo={repo}
          actions={actions}
          unpushed={unpushed}
          inHeadHistory={inHeadHistory}
        />
      </ContextMenu>
      {expanded ? (
        <div style={{ paddingLeft: depth * SCM_VIEW_INDENT_PX }}>
          <GitHistoryCommitFiles
            state={files ?? { status: 'loading' }}
            author={item.author}
            timestamp={item.timestamp}
            onOpenFile={(entry, event) => actions.openCommitFile(item, entry, event)}
            onOpenAll={() => void actions.openHistoryCommitDiff(item)}
          />
        </div>
      ) : null}
    </>
  )
}
