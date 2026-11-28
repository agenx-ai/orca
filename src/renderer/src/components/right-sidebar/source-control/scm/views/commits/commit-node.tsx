import React from 'react'
import { ArrowUp } from 'lucide-react'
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
import { GitAuthorAvatar } from '../git-author-avatar'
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
          className="size-3.5 text-[color:var(--git-decoration-added)]"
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

/** One commit: ref badges, subject, author and age; expands to its files. */
export function CommitNode({
  item,
  listId,
  depth,
  unpushed,
  menuUnpushed,
  expanded,
  files,
  loadedAt,
  repo,
  actions,
  inHeadHistory = false,
  onToggle
}: {
  item: GitHistoryItem
  listId: string
  depth: number
  unpushed: boolean | undefined
  menuUnpushed: boolean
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
  const t = useTranslate()
  const nodeId = `commit:${JSON.stringify([listId, item.id])}`
  const refs = dedupeRemoteTrackingRefs(item.references ?? [])
  const age =
    item.timestamp !== undefined && loadedAt > 0
      ? formatUiCoarseRelativeTime(item.timestamp - loadedAt, intlLocale)
      : ''
  const description =
    item.author && age
      ? t('sourceControl.views.commitDescription', '{{author}}, {{time}}', {
          author: item.author,
          time: age
        })
      : item.author || age
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <ScmViewTreeRow
            nodeId={nodeId}
            data-testid="scm-commit-row"
            data-commit={item.id}
            data-unpushed={unpushed ? 'true' : undefined}
            depth={depth}
            expanded={expanded}
            icon={
              unpushed ? (
                <UnpushedIcon />
              ) : unpushed === undefined ? (
                <span />
              ) : (
                <GitAuthorAvatar name={item.author} email={item.authorEmail} />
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
          unpushed={menuUnpushed}
          inHeadHistory={inHeadHistory}
        />
      </ContextMenu>
      {expanded ? (
        <div style={{ paddingLeft: depth * SCM_VIEW_INDENT_PX }}>
          <GitHistoryCommitFiles
            selectionPrefix={nodeId}
            state={files ?? { status: 'loading' }}
            onOpenFile={(entry, event) => actions.openCommitFile(item, entry, event)}
            onOpenAll={() => void actions.openHistoryCommitDiff(item)}
          />
        </div>
      ) : null}
    </>
  )
}
