import React from 'react'
import { ArrowRightLeft, Tag } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiCoarseRelativeTime } from '@/i18n/relative-time-format'
import type { GitTagEntry } from '../../../../../../../../shared/git/tags/git-tag'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { CommitNodeActions } from '../commits/commit-node-menu'
import { gitDateMs } from '../scm-view-git-date'
import { ScmViewRefCommits } from '../scm-view-ref-commits'
import { ScmViewRowAction } from '../scm-view-row-action'
import { ScmViewTreeRow } from '../scm-view-tree-row'
import { useRefCommitPages } from '../use-ref-commit-pages'
import { TagNodeMenu } from './tag-node-menu'
import type { TagActions } from './use-tag-actions'

function TagCommits({
  repo,
  tag,
  depth,
  refreshRevision,
  commitActions
}: {
  repo: ScmRepo
  tag: GitTagEntry
  depth: number
  refreshRevision: number
  commitActions: CommitNodeActions
}): React.JSX.Element {
  const commits = useRefCommitPages(repo, `refs/tags/${tag.name}`, refreshRevision)
  return (
    <ScmViewRefCommits
      state={commits.state}
      listId={tag.name}
      repo={repo}
      actions={commitActions}
      depth={depth}
      onLoadMore={commits.loadMore}
    />
  )
}

/** One tag: name, short SHA and age; expands to the commits it reaches, each to its files. */
export function TagNode({
  tag,
  repo,
  depth,
  expanded,
  loadedAt,
  refreshRevision,
  actions,
  commitActions,
  onToggle
}: {
  tag: GitTagEntry
  repo: ScmRepo
  depth: number
  expanded: boolean
  loadedAt: number
  refreshRevision: number
  actions: TagActions
  commitActions: CommitNodeActions
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const date = gitDateMs(tag.date)
  const age =
    date !== null && loadedAt > 0 ? formatUiCoarseRelativeTime(date - loadedAt, intlLocale) : ''
  // Older hosts omit `target`; there a tag without a message is taken as lightweight, whose ref is the commit.
  const sha = tag.target === undefined ? (tag.message === null ? tag.commit : '') : tag.target
  const description = [sha?.slice(0, 7) ?? '', age].filter(Boolean).join(' • ')
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <ScmViewTreeRow
            nodeId={`tag:${tag.name}`}
            data-testid="scm-tag-row"
            data-tag={tag.name}
            depth={depth}
            expanded={expanded}
            icon={<Tag className="size-3.5 text-muted-foreground" />}
            label={tag.name}
            description={description}
            tooltip={tag.message ? `${tag.name}  ${tag.message}` : tag.name}
            onActivate={onToggle}
            actions={
              <ScmViewRowAction
                data-testid="scm-tag-switch"
                label={t('sourceControl.views.tags.switch', 'Switch to Tag')}
                blockedReason={actions.switchBlocked(tag)}
                disabled={actions.busy}
                onClick={() => actions.switchTo(tag)}
              >
                <ArrowRightLeft className="size-3" />
              </ScmViewRowAction>
            }
          />
        </ContextMenuTrigger>
        <TagNodeMenu tag={tag} repo={repo} actions={actions} />
      </ContextMenu>
      {expanded ? (
        <TagCommits
          repo={repo}
          tag={tag}
          depth={depth + 1}
          refreshRevision={refreshRevision}
          commitActions={commitActions}
        />
      ) : null}
    </>
  )
}
